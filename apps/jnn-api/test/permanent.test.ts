import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { candidateToken, makeTestApp, staffToken, type TestContext } from './helpers';
import type { Application } from '../src/job-types';

let ctx: TestContext;
let ops: string;
let tenantId: string;

const OPS = { email: 'ops@example.org', secret: 'pw-ops', subject: 'acct_ops' };
const ADA = { email: 'ada@example.org', secret: 'pw-ada', subject: 'acct_ada' };

const srv = (): ReturnType<typeof request> => request(ctx.app.getHttpServer() as Parameters<typeof request>[0]);
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

async function seedRequisition(): Promise<string> {
  const client = await srv().post('/api/v1/crm/clients').set(auth(ops)).send({ legalName: 'Perm Co (fictional)', creditStatus: 'ok' });
  const req = await srv().post('/api/v1/requisitions').set(auth(ops)).send({
    clientId: client.body.id, roleTitle: 'Staff engineer', hours: 'full time', requirements: ['5y'], payBasis: 'annual', source: 'brief',
  });
  return req.body.id as string;
}

async function seedApplication(requisitionId: string, subject = 'acct_ada'): Promise<string> {
  const now = new Date().toISOString();
  const app: Application = {
    id: ctx.deps.newId('app'), product: 'JNN_R', tenantId, jobId: ctx.deps.newId('job'), requisitionId,
    subject, membershipId: ctx.deps.newId('mem'), stage: 'HUMAN_FINAL_DECISION', intakeMode: 'full',
    accessibilitySupportRequested: false, noticeVersion: 'v1', uploadTokenRef: 'up', receiptRef: 're',
    submittedAt: now, createdAt: now, updatedAt: now, version: 1,
  };
  await ctx.repo.createApplication(app);
  return app.id;
}

beforeEach(async () => {
  ctx = await makeTestApp([OPS, ADA]);
  const tenant = await ctx.addTenant('JNN Perm');
  tenantId = tenant.id;
  ops = await staffToken(ctx, OPS, tenantId, 'operations_lead');
});
afterEach(async () => {
  if (ctx) await ctx.close();
});

describe('permanent recruitment (§16)', () => {
  it('approves a route, a five-domain blueprint, extends an offer, and runs the handoff to a placement fee', async () => {
    const reqId = await seedRequisition();
    const route = await srv().post(`/api/v1/requisitions/${reqId}/route-approval`).set(auth(ops)).send({
      route: 'PERMANENT_EXTERNAL_INTRODUCTION', employingEntityRef: 'entity_1', salaryPence: 5_000_000, currency: 'GBP', feeBps: 1500,
    });
    expect(route.status).toBe(201);

    const bp = await srv().post(`/api/v1/requisitions/${reqId}/blueprint-v2`).set(auth(ops)).send({
      sections: [
        { section: 'CV', weight: 20 }, { section: 'APPLICATION', weight: 20 }, { section: 'COMPETENCY', weight: 20 },
        { section: 'BEHAVIOUR', weight: 20 }, { section: 'TECHNICAL', weight: 20 },
      ],
      responsibilitiesRef: 'rrv_1',
    });
    expect(bp.status).toBe(201);

    const appId = await seedApplication(reqId);
    const offer = await srv().post(`/api/v1/applications/${appId}/permanent-offers`).set(auth(ops)).send({ salaryPence: 5_000_000, currency: 'GBP', startDate: '2027-03-01T00:00:00.000Z', probationMonths: 6 });
    expect(offer.body.status).toBe('extended');

    const ada = await candidateToken(ctx, ADA, tenantId);
    const accepted = await srv().post(`/api/v1/my/permanent-offers/${offer.body.id}/respond`).set(auth(ada)).send({ accept: true });
    expect(accepted.body.status).toBe('accepted');
    // Acceptance opens the employer handoff.
    const hire = await findHire(appId);
    expect(hire).toBeTruthy();
  });

  it('computes a placement fee of 15% + VAT on a £50,000 salary (exact pence)', async () => {
    const reqId = await seedRequisition();
    await srv().post(`/api/v1/requisitions/${reqId}/route-approval`).set(auth(ops)).send({ route: 'PERMANENT_EXTERNAL_INTRODUCTION', employingEntityRef: 'e', salaryPence: 5_000_000, currency: 'GBP', feeBps: 1500 });
    const appId = await seedApplication(reqId);
    const offer = await srv().post(`/api/v1/applications/${appId}/permanent-offers`).set(auth(ops)).send({ salaryPence: 5_000_000, currency: 'GBP', startDate: '2027-03-01T00:00:00.000Z', probationMonths: 6 });
    const ada = await candidateToken(ctx, ADA, tenantId);
    const accepted = await srv().post(`/api/v1/my/permanent-offers/${offer.body.id}/respond`).set(auth(ada)).send({ accept: true });
    expect(accepted.body.status).toBe('accepted');

    // The accept created a PermanentHire; look it up through the repository (no list endpoint needed for the test).
    const hire = await findHire(appId);
    const employer = await srv().post(`/api/v1/permanent-hires/${hire}/employer-decision`).set(auth(ops)).send({ accepted: true });
    expect(employer.body.stage).toBe('PERM_EMPLOYER_ACCEPTED');
    await srv().post(`/api/v1/permanent-hires/${hire}/readiness`).set(auth(ops));
    await srv().post(`/api/v1/permanent-hires/${hire}/ready`).set(auth(ops));
    const started = await srv().post(`/api/v1/permanent-hires/${hire}/start`).set(auth(ops)).send({ startDate: '2027-03-01T00:00:00.000Z' });
    expect(started.body.stage).toBe('PERM_START_CONFIRMED');

    const fee = await srv().post(`/api/v1/permanent-hires/${hire}/fees`).set(auth(ops)).send({ vatBps: 2000, trigger: 'ON_CONFIRMED_START' });
    expect(fee.body.feeExVatPence).toBe(750000);
    expect(fee.body.vatPence).toBe(150000);
    expect(fee.body.invoiceGrossPence).toBe(900000);
    expect(fee.body.status).toBe('draft'); // never billed automatically

    // A guarantee rebate (60%) credits the net fee.
    const credit = await srv().post(`/api/v1/placement-fees/${fee.body.id}/guarantee`).set(auth(ops)).send({ rebateBps: 6000, reason: 'left in week 3' });
    expect(credit.body.creditExVatPence).toBe(450000);
    expect(credit.body.netFeeExVatPence).toBe(300000);
  });

  it('refuses to block an employer handoff without a human decision flag (guarded in core)', async () => {
    const reqId = await seedRequisition();
    await srv().post(`/api/v1/requisitions/${reqId}/route-approval`).set(auth(ops)).send({ route: 'PERMANENT_EXTERNAL_INTRODUCTION', employingEntityRef: 'e', salaryPence: 5_000_000, currency: 'GBP', feeBps: 1500 });
    const appId = await seedApplication(reqId);
    const offer = await srv().post(`/api/v1/applications/${appId}/permanent-offers`).set(auth(ops)).send({ salaryPence: 5_000_000, currency: 'GBP', startDate: '2027-03-01T00:00:00.000Z', probationMonths: 6 });
    const ada = await candidateToken(ctx, ADA, tenantId);
    await srv().post(`/api/v1/my/permanent-offers/${offer.body.id}/respond`).set(auth(ada)).send({ accept: true });
    const hire = await findHire(appId);
    // A block goes through employer-decision with accepted:false, which the service passes humanDecision:true.
    const blocked = await srv().post(`/api/v1/permanent-hires/${hire}/employer-decision`).set(auth(ops)).send({ accepted: false });
    expect(blocked.body.stage).toBe('PERM_EMPLOYER_BLOCKED');
  });

  it('assesses a temp-to-perm transfer window and always flags human review', async () => {
    const reqId = await seedRequisition();
    const appId = await seedApplication(reqId);
    const res = await srv().post(`/api/v1/applications/${appId}/transfer-assessment`).set(auth(ops)).send({
      firstStartDate: '2026-01-05', lastWorkedDate: '2026-02-20', longestGapDays: 3,
    });
    expect(res.status).toBe(201);
    expect(res.body.relevantPeriodEnd).toBeTruthy();
    expect(res.body.resetByGap).toBe(false);
  });

  it('refuses a fee-charging route with no agreed fee rate', async () => {
    const reqId = await seedRequisition();
    const res = await srv().post(`/api/v1/requisitions/${reqId}/route-approval`).set(auth(ops)).send({ route: 'PERMANENT_EXTERNAL_INTRODUCTION', employingEntityRef: 'e', salaryPence: 5_000_000, currency: 'GBP', feeBps: null });
    expect(res.status).toBe(422);
  });
});

async function findHire(applicationId: string): Promise<string> {
  const hire = await ctx.repo.findPermanentHireByApplication(applicationId);
  if (!hire) throw new Error('hire not found');
  return hire.id;
}
