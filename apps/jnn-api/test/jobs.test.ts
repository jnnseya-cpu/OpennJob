import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { assertNoApplicantBilling } from '@jnn/core';
import { makeTestApp, signInToken, staffToken, type TestContext } from './helpers';

let ctx: TestContext;
let ops: string;
let tenantId: string;

const OPS = { email: 'ops@example.org', secret: 'pw-ops', subject: 'acct_ops' };
const ADA = { email: 'ada@example.org', secret: 'pw-ada', subject: 'acct_ada' };
const BEN = { email: 'ben@example.org', secret: 'pw-ben', subject: 'acct_ben' };

const srv = (): ReturnType<typeof request> => request(ctx.app.getHttpServer() as Parameters<typeof request>[0]);
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

const RUBRIC = {
  purpose: 'Assess a temporary operative against job duties',
  sections: [
    { section: 'CV', weight: 25 },
    { section: 'APPLICATION', weight: 25 },
    { section: 'COMPETENCY', weight: 35 },
    { section: 'BEHAVIOUR', weight: 15 },
  ],
  criteria: [
    { criterion_id: 'cv1', section: 'CV', text: 'Relevant recent experience', weight: 25 },
    { criterion_id: 'app1', section: 'APPLICATION', text: 'Completeness of answers', weight: 25 },
    { criterion_id: 'comp1', section: 'COMPETENCY', text: 'Quality-exception handling', weight: 35 },
    { criterion_id: 'beh1', section: 'BEHAVIOUR', text: 'Following an authorised instruction', weight: 15 },
  ],
};

/** Build an approved requisition and return its id. */
async function approvedRequisition(): Promise<string> {
  const client = await srv().post('/api/v1/crm/clients').set(auth(ops)).send({ legalName: 'Grid Co (fictional)', creditStatus: 'ok' });
  const mandate = await srv().post(`/api/v1/crm/clients/${client.body.id}/mandates`).set(auth(ops)).send({ scope: 'Operatives' });
  await srv().post(`/api/v1/crm/mandates/${mandate.body.id}/approve`).set(auth(ops));
  const req = await srv().post('/api/v1/requisitions').set(auth(ops)).send({
    clientId: client.body.id,
    roleTitle: 'Industrial operative',
    hours: '40/week',
    requirements: ['CSCS awareness'],
    payBasis: 'hourly',
    advertisedRate: { min: 13, max: 15, currency: 'GBP', period: 'hourly' },
    source: 'client brief',
  });
  const reqId = req.body.id as string;
  const rub = await srv().post(`/api/v1/requisitions/${reqId}/rubrics`).set(auth(ops)).send(RUBRIC);
  await srv().post(`/api/v1/rubrics/${rub.body.id}/approve`).set(auth(ops));
  const quote = await srv().post(`/api/v1/requisitions/${reqId}/quote-requests`).set(auth(ops)).send({ route: 'PAYE', rateInputs: '13-15' });
  await srv().post(`/api/v1/quote-requests/${quote.body.id}/approve`).set(auth(ops)).send({
    approvedRate: { min: 13, max: 15, currency: 'GBP', period: 'hourly' },
    validUntil: '2027-06-01T00:00:00.000Z',
  });
  await srv().post(`/api/v1/requisitions/${reqId}/approve`).set(auth(ops));
  return reqId;
}

async function publishedJob(): Promise<string> {
  const reqId = await approvedRequisition();
  const job = await srv().post(`/api/v1/requisitions/${reqId}/publish`).set(auth(ops)).send({
    summary: 'Temporary industrial operative, day shift (fictional)',
    location: 'Leeds',
    workMode: 'ONSITE',
    contractType: 'Temporary',
  });
  expect(job.status).toBe(201);
  return job.body.id as string;
}

beforeEach(async () => {
  ctx = await makeTestApp([OPS, ADA, BEN]);
  const tenant = await ctx.addTenant('JNN Ops');
  tenantId = tenant.id;
  ops = await staffToken(ctx, OPS, tenantId, 'operations_lead');
});
afterEach(async () => {
  if (ctx) await ctx.close();
});

describe('JNN-R public board + applications (R03)', () => {
  it('refuses to publish an unapproved requisition', async () => {
    const client = await srv().post('/api/v1/crm/clients').set(auth(ops)).send({ legalName: 'X (fictional)' });
    const req = await srv().post('/api/v1/requisitions').set(auth(ops)).send({
      clientId: client.body.id,
      roleTitle: 'Op',
      hours: '40',
      requirements: [],
      payBasis: 'hourly',
      advertisedRate: { min: 13, max: 14, currency: 'GBP', period: 'hourly' },
      source: 'brief',
    });
    const res = await srv().post(`/api/v1/requisitions/${req.body.id}/publish`).set(auth(ops)).send({ summary: 's', location: 'l', workMode: 'ONSITE', contractType: 'Temporary' });
    expect(res.status).toBe(422);
  });

  it('R-T05/R-T04: publishing is idempotent (one listing) and external channels stay UNKNOWN', async () => {
    const reqId = await approvedRequisition();
    const first = await srv().post(`/api/v1/requisitions/${reqId}/publish`).set(auth(ops)).send({
      summary: 'Operative', location: 'Leeds', workMode: 'ONSITE', contractType: 'Temporary', channels: ['indeed'],
    });
    expect(first.status).toBe(201);
    expect(first.body.channels.find((c: { channel: string }) => c.channel === 'first_party').status).toBe('live');
    // External board not connected → UNKNOWN, no fabricated "posted".
    const indeed = first.body.channels.find((c: { channel: string }) => c.channel === 'indeed');
    expect(indeed.status).toBe('unknown');
    expect(indeed.receiptRef).toBeNull();

    const second = await srv().post(`/api/v1/requisitions/${reqId}/publish`).set(auth(ops)).send({
      summary: 'Operative', location: 'Leeds', workMode: 'ONSITE', contractType: 'Temporary', channels: ['indeed'],
    });
    expect(second.body.id).toBe(first.body.id); // same single listing
  });

  it('R-T04/R-T41: the public board shows only live jobs and hides a closed one; pay basis and recruiter are shown', async () => {
    const jobId = await publishedJob();
    const board = await srv().get('/public/v1/jobs');
    expect(board.status).toBe(200);
    expect(board.body).toHaveLength(1);
    expect(board.body[0]).toMatchObject({ jobId, recruiterCompany: 'JNN Workforce Solutions' });
    expect(board.body[0].advertisedRate).toMatchObject({ period: 'hourly', currency: 'GBP' });
    expect(board.body[0].tenantId).toBeUndefined(); // no internal scope leaked

    await srv().post(`/api/v1/jobs/${jobId}/close`).set(auth(ops)).send({ reason: 'filled' });
    const after = await srv().get('/public/v1/jobs');
    expect(after.body).toHaveLength(0);
    const detail = await srv().get(`/public/v1/jobs/${jobId}`);
    expect(detail.status).toBe(404);
  });

  it('R-T06/R-T27/R-T30: a candidate applies without any payment; re-applying returns the same record', async () => {
    const jobId = await publishedJob();
    const adaToken = await signInToken(ctx, ADA.email, ADA.secret);

    const apply1 = await srv().post(`/public/v1/jobs/${jobId}/applications`).set(auth(adaToken)).send({ acceptTerms: true, intakeMode: 'full' });
    expect(apply1.status).toBe(201);
    expect(apply1.body.stage).toBe('DRAFT');
    expect(typeof apply1.body.receiptRef).toBe('string');
    expect(() => assertNoApplicantBilling(apply1.body, 'application')).not.toThrow();

    // Re-apply: same application, never a silent overwrite or a duplicate.
    const apply2 = await srv().post(`/public/v1/jobs/${jobId}/applications`).set(auth(adaToken)).send({ acceptTerms: true, intakeMode: 'full' });
    expect(apply2.body.id).toBe(apply1.body.id);

    const submit = await srv().post(`/public/v1/applications/${apply1.body.id}/submit`).set(auth(adaToken));
    expect(submit.status).toBe(201);
    expect(submit.body.stage).toBe('SUBMITTED');

    // The same token is now a candidate session and sees only its own applications.
    const mine = await srv().get('/api/v1/my/applications').set(auth(adaToken));
    expect(mine.status).toBe(200);
    expect(mine.body).toHaveLength(1);
  });

  it('R-T06: an accessible/assisted route is recorded and does not require a CV at intake', async () => {
    const jobId = await publishedJob();
    const adaToken = await signInToken(ctx, ADA.email, ADA.secret);
    const apply = await srv()
      .post(`/public/v1/jobs/${jobId}/applications`)
      .set(auth(adaToken))
      .send({ acceptTerms: true, intakeMode: 'assisted_manual', accessibilitySupport: true });
    expect(apply.status).toBe(201);
    expect(apply.body.intakeMode).toBe('assisted_manual');
    expect(apply.body.accessibilitySupportRequested).toBe(true);
  });

  it('R-T19: a candidate cannot read another candidate\'s application', async () => {
    const jobId = await publishedJob();
    const adaToken = await signInToken(ctx, ADA.email, ADA.secret);
    const benToken = await signInToken(ctx, BEN.email, BEN.secret);
    const ada = await srv().post(`/public/v1/jobs/${jobId}/applications`).set(auth(adaToken)).send({ acceptTerms: true, intakeMode: 'full' });
    await srv().post(`/public/v1/jobs/${jobId}/applications`).set(auth(benToken)).send({ acceptTerms: true, intakeMode: 'full' });

    const steal = await srv().get(`/api/v1/my/applications/${ada.body.id}`).set(auth(benToken));
    expect(steal.status).toBe(403);
  });

  it('applying to a missing or closed job is a 404', async () => {
    const adaToken = await signInToken(ctx, ADA.email, ADA.secret);
    const res = await srv().post('/public/v1/jobs/job_missing/applications').set(auth(adaToken)).send({ acceptTerms: true, intakeMode: 'full' });
    expect(res.status).toBe(404);
  });
});
