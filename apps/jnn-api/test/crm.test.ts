import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { makeTestApp, staffToken, type TestContext } from './helpers';

let ctx: TestContext;
let token: string;
let tenantId: string;
const OPS = { email: 'ops@example.org', secret: 'pw-ops', subject: 'acct_ops' };
const OPS2 = { email: 'ops2@example.org', secret: 'pw-ops2', subject: 'acct_ops2' };

const srv = (): ReturnType<typeof request> => request(ctx.app.getHttpServer() as Parameters<typeof request>[0]);
const auth = (t = token) => ({ Authorization: `Bearer ${t}` });

const VALID_RUBRIC = {
  purpose: 'Assess a temporary operative against job duties',
  sections: [
    { section: 'CV', weight: 25 },
    { section: 'APPLICATION', weight: 25 },
    { section: 'COMPETENCY', weight: 35 },
    { section: 'BEHAVIOUR', weight: 15 },
  ],
  criteria: [
    { criterion_id: 'cv1', section: 'CV', text: 'Relevant recent experience', weight: 25 },
    { criterion_id: 'app1', section: 'APPLICATION', text: 'Completeness of application answers', weight: 25 },
    { criterion_id: 'comp1', section: 'COMPETENCY', text: 'Quality-exception handling', weight: 35 },
    { criterion_id: 'beh1', section: 'BEHAVIOUR', text: 'Following an authorised instruction', weight: 15 },
  ],
};

async function approvedClient(): Promise<{ clientId: string; mandateId: string }> {
  const client = await srv().post('/api/v1/crm/clients').set(auth()).send({ legalName: 'Grid Co (fictional)', creditStatus: 'ok' });
  const mandate = await srv().post(`/api/v1/crm/clients/${client.body.id}/mandates`).set(auth()).send({ scope: 'Industrial operatives' });
  await srv().post(`/api/v1/crm/mandates/${mandate.body.id}/approve`).set(auth());
  return { clientId: client.body.id as string, mandateId: mandate.body.id as string };
}

beforeEach(async () => {
  ctx = await makeTestApp([OPS, OPS2]);
  const tenant = await ctx.addTenant('JNN Ops');
  tenantId = tenant.id;
  token = await staffToken(ctx, OPS, tenantId, 'operations_lead');
});
afterEach(async () => {
  if (ctx) await ctx.close();
});

describe('JNN-R CRM + requisitions + rubrics (R02)', () => {
  it('R-T01: a look-alike company is held for human review, never auto-merged', async () => {
    const first = await srv().post('/api/v1/crm/prospects').set(auth()).send({ legalName: 'Acme Ltd', knownAliases: [], sourceBasis: 'inbound enquiry' });
    expect(first.status).toBe(201);
    expect(first.body.status).toBe('new');

    const dup = await srv().post('/api/v1/crm/prospects').set(auth()).send({ legalName: 'ACME Limited', knownAliases: ['Acme'], sourceBasis: 'referral' });
    expect(dup.status).toBe(201);
    expect(dup.body.status).toBe('duplicate_review');
    expect(dup.body.possibleDuplicateOf).toContain(first.body.id);

    // Two distinct records survive — no silent merge.
    const list = await srv().get('/api/v1/crm/prospects').set(auth());
    expect(list.body).toHaveLength(2);
  });

  it('R-T03: a rubric with prohibited criteria cannot be approved; a clean one locks with a signed hash', async () => {
    const { clientId } = await approvedClient();
    const req = await srv().post('/api/v1/requisitions').set(auth()).send({
      clientId,
      roleTitle: 'Industrial operative',
      hours: '40/week',
      requirements: ['CSCS awareness'],
      payBasis: 'hourly',
      advertisedRate: { min: 13, max: 15, currency: 'GBP', period: 'hourly' },
      source: 'client brief',
    });
    const reqId = req.body.id as string;

    const badRubric = {
      ...VALID_RUBRIC,
      criteria: [
        { criterion_id: 'cv1', section: 'CV', text: 'Candidate age and nationality preferred', weight: 25 },
        { criterion_id: 'app1', section: 'APPLICATION', text: 'Completeness of answers', weight: 25 },
        { criterion_id: 'comp1', section: 'COMPETENCY', text: 'Quality-exception handling', weight: 35 },
        { criterion_id: 'beh1', section: 'BEHAVIOUR', text: 'Following an authorised instruction', weight: 15 },
      ],
    };
    const bad = await srv().post(`/api/v1/requisitions/${reqId}/rubrics`).set(auth()).send(badRubric);
    expect(bad.status).toBe(201);
    expect(bad.body.fairnessFlags.length).toBeGreaterThan(0);
    const badApprove = await srv().post(`/api/v1/rubrics/${bad.body.id}/approve`).set(auth());
    expect(badApprove.status).toBe(422);
    expect(badApprove.body.field_errors.map((f: { field: string }) => f.field)).toContain('cv1');

    const good = await srv().post(`/api/v1/requisitions/${reqId}/rubrics`).set(auth()).send(VALID_RUBRIC);
    const goodApprove = await srv().post(`/api/v1/rubrics/${good.body.id}/approve`).set(auth());
    expect(goodApprove.status).toBe(201);
    expect(goodApprove.body.status).toBe('approved');
    expect(typeof goodApprove.body.lockedHash).toBe('string');

    // Immutable once approved.
    const reapprove = await srv().post(`/api/v1/rubrics/${good.body.id}/approve`).set(auth());
    expect(reapprove.status).toBe(423);
  });

  it('R-T02: a requisition cannot be approved until every gate clears; nothing is promised before that', async () => {
    const { clientId } = await approvedClient();
    const req = await srv().post('/api/v1/requisitions').set(auth()).send({
      clientId,
      roleTitle: 'Warehouse operative',
      hours: '37.5/week',
      requirements: ['Manual handling'],
      payBasis: 'unspecified', // ambiguous pay basis
      source: 'client brief',
    });
    const reqId = req.body.id as string;

    // Ambiguous pay basis and no quote/rubric: approval refused, blocking gates reported.
    const blocked = await srv().post(`/api/v1/requisitions/${reqId}/approve`).set(auth());
    expect(blocked.status).toBe(422);
    const gates = blocked.body.field_errors.map((f: { field: string }) => f.field);
    expect(gates).toEqual(expect.arrayContaining(['payBasisClear', 'quoteApproved', 'rubricApproved']));
    expect(gates).not.toContain('mandateApproved'); // mandate was approved, so that gate is met
  });

  it('R-T02: an expired quote and a credit hold both block approval; a fresh quote clears it', async () => {
    const { clientId } = await approvedClient();
    const req = await srv().post('/api/v1/requisitions').set(auth()).send({
      clientId,
      roleTitle: 'Industrial operative',
      hours: '40/week',
      requirements: ['CSCS awareness'],
      payBasis: 'hourly',
      advertisedRate: { min: 13, max: 15, currency: 'GBP', period: 'hourly' },
      source: 'client brief',
    });
    const reqId = req.body.id as string;

    // Rubric approved.
    const rub = await srv().post(`/api/v1/requisitions/${reqId}/rubrics`).set(auth()).send(VALID_RUBRIC);
    await srv().post(`/api/v1/rubrics/${rub.body.id}/approve`).set(auth());

    // Quote approved but already expired → quoteApproved gate fails.
    const quote = await srv().post(`/api/v1/requisitions/${reqId}/quote-requests`).set(auth()).send({ route: 'PAYE via employer', rateInputs: '13-15/hr' });
    await srv().post(`/api/v1/quote-requests/${quote.body.id}/approve`).set(auth()).send({
      approvedRate: { min: 13, max: 15, currency: 'GBP', period: 'hourly' },
      validUntil: '2026-01-01T00:00:00.000Z', // in the past relative to the 2027 test clock
    });
    const expired = await srv().post(`/api/v1/requisitions/${reqId}/approve`).set(auth());
    expect(expired.status).toBe(422);
    expect(expired.body.field_errors.map((f: { field: string }) => f.field)).toContain('quoteApproved');

    // Refresh the quote with a future validity.
    const quote2 = await srv().post(`/api/v1/requisitions/${reqId}/quote-requests`).set(auth()).send({ route: 'PAYE via employer', rateInputs: '13-15/hr' });
    await srv().post(`/api/v1/quote-requests/${quote2.body.id}/approve`).set(auth()).send({
      approvedRate: { min: 13, max: 15, currency: 'GBP', period: 'hourly' },
      validUntil: '2027-06-01T00:00:00.000Z',
    });
    const ok = await srv().post(`/api/v1/requisitions/${reqId}/approve`).set(auth());
    expect(ok.status).toBe(201);
    expect(ok.body.status).toBe('approved');
    // Worker wage/assignment basis is disclosed on the approved requisition.
    expect(ok.body.advertisedRate).toMatchObject({ min: 13, currency: 'GBP', period: 'hourly' });

    // A later credit hold is visible on re-read gates (placement would be blocked downstream).
    const client = await srv().post('/api/v1/crm/clients').set(auth()).send({ legalName: 'Other (fictional)', creditStatus: 'hold' });
    const reqHold = await srv().post('/api/v1/requisitions').set(auth()).send({
      clientId: client.body.id,
      roleTitle: 'Operative',
      hours: '40',
      requirements: [],
      payBasis: 'hourly',
      advertisedRate: { min: 13, max: 14, currency: 'GBP', period: 'hourly' },
      source: 'brief',
    });
    const blockedByCredit = await srv().post(`/api/v1/requisitions/${reqHold.body.id}/approve`).set(auth());
    expect(blockedByCredit.status).toBe(422);
    expect(blockedByCredit.body.field_errors.map((f: { field: string }) => f.field)).toContain('clientCreditOk');
  });

  it('R-T19: a requisition in another tenant is not visible to a different tenant (scope-safe 404)', async () => {
    const { clientId } = await approvedClient();
    const req = await srv().post('/api/v1/requisitions').set(auth()).send({
      clientId,
      roleTitle: 'Operative',
      hours: '40',
      requirements: [],
      payBasis: 'hourly',
      advertisedRate: { min: 13, max: 14, currency: 'GBP', period: 'hourly' },
      source: 'brief',
    });
    expect(req.status).toBe(201);

    // A second tenant with its own operations lead, sharing the same process.
    const otherTenant = await ctx.addTenant('Rival Desk');
    const otherToken = await staffToken(ctx, OPS2, otherTenant.id, 'operations_lead');

    const crossTenant = await srv().get(`/api/v1/requisitions/${req.body.id}`).set(auth(otherToken));
    expect(crossTenant.status).toBe(404);

    // A genuinely missing id returns the same 404 — no leak that it exists elsewhere.
    const missing = await srv().get('/api/v1/requisitions/req_does_not_exist').set(auth(otherToken));
    expect(missing.status).toBe(404);
  });
});
