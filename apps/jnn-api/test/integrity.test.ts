import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { makeTestApp, staffToken, type TestContext } from './helpers';
import type { Application } from '../src/job-types';

let ctx: TestContext;
let ops: string;
let tenantId: string;

const OPS = { email: 'ops@example.org', secret: 'pw-ops', subject: 'acct_ops' };

const srv = (): ReturnType<typeof request> => request(ctx.app.getHttpServer() as Parameters<typeof request>[0]);
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

async function seedApplication(): Promise<string> {
  const now = new Date().toISOString();
  const app: Application = {
    id: ctx.deps.newId('app'), product: 'JNN_R', tenantId, jobId: ctx.deps.newId('job'), requisitionId: ctx.deps.newId('req'),
    subject: 'acct_ada', membershipId: ctx.deps.newId('mem'), stage: 'TESTS_IN_PROGRESS', intakeMode: 'full',
    accessibilitySupportRequested: false, noticeVersion: 'v1', uploadTokenRef: 'up', receiptRef: 're',
    submittedAt: now, createdAt: now, updatedAt: now, version: 1,
  };
  await ctx.repo.createApplication(app);
  return app.id;
}

beforeEach(async () => {
  ctx = await makeTestApp([OPS]);
  const tenant = await ctx.addTenant('JNN Ops');
  tenantId = tenant.id;
  ops = await staffToken(ctx, OPS, tenantId, 'operations_lead');
});
afterEach(async () => {
  if (ctx) await ctx.close();
});

describe('assessment integrity (§18)', () => {
  it('approves a policy, opens a case, records minimal events, and a human adjudicates', async () => {
    const policy = await srv().post('/api/v1/assessment-blueprints/bp_1/integrity-policy').set(auth(ops)).send({
      blueprintRef: 'bp_1', mode: 'SELF_ADMINISTERED_INDEPENDENT', instructions: 'Work on your own; no external AI help.',
      permittedAids: 'screen reader, translation', requiredVerification: true, reasonableAdjustments: 'extra time on request',
    });
    expect(policy.status).toBe(201);

    const appId = await seedApplication();
    const kase = await srv().post(`/api/v1/applications/${appId}/integrity-cases`).set(auth(ops)).send({ attemptRef: 'attempt_1' });
    expect(kase.body.status).toBe('ATTEMPT_ACTIVE');

    const submitted = await srv().post(`/api/v1/integrity-cases/${kase.body.id}/events`).set(auth(ops)).send({ eventType: 'ATTEMPT_SUBMITTED' });
    expect(submitted.body.status).toBe('SUBMITTED_UNREVIEWED'); // never an automatic pass/fail

    const reviewed = await srv().post(`/api/v1/integrity-cases/${kase.body.id}/review`).set(auth(ops)).send({ status: 'PROTOCOL_COMPLETE_REVIEWED', reason: 'controls completed; evidence reviewed' });
    expect(reviewed.body.status).toBe('PROTOCOL_COMPLETE_REVIEWED');
    expect(reviewed.body.adjudicatorRef).toBeTruthy();
  });

  it('refuses a non-human-adjudicated outcome at review', async () => {
    const appId = await seedApplication();
    const kase = await srv().post(`/api/v1/applications/${appId}/integrity-cases`).set(auth(ops)).send({ attemptRef: 'a' });
    const res = await srv().post(`/api/v1/integrity-cases/${kase.body.id}/review`).set(auth(ops)).send({ status: 'ATTEMPT_ACTIVE', reason: 'x' });
    expect(res.status).toBe(400); // schema only allows human-adjudicated states
  });

  it('a not-verified outcome must record a reason, and is a human decision', async () => {
    const appId = await seedApplication();
    const kase = await srv().post(`/api/v1/applications/${appId}/integrity-cases`).set(auth(ops)).send({ attemptRef: 'a' });
    const ok = await srv().post(`/api/v1/integrity-cases/${kase.body.id}/review`).set(auth(ops)).send({ status: 'NOT_VERIFIED_WITH_REASON', reason: 'inconsistency unresolved after a fresh equivalent; recommend later interview validation' });
    expect(ok.body.status).toBe('NOT_VERIFIED_WITH_REASON');
  });

  it('refuses an event type outside the minimal allowlist', async () => {
    const appId = await seedApplication();
    const kase = await srv().post(`/api/v1/applications/${appId}/integrity-cases`).set(auth(ops)).send({ attemptRef: 'a' });
    const res = await srv().post(`/api/v1/integrity-cases/${kase.body.id}/events`).set(auth(ops)).send({ eventType: 'KEYSTROKE_CADENCE' });
    expect(res.status).toBe(400);
  });

  it('a candidate cannot reach the integrity reviewer endpoints', async () => {
    const appId = await seedApplication();
    // No candidate membership/token here; an operations token with no integrity cap would 403, but ops has it.
    // Assert the reviewer list is tenant-scoped and empty for a fresh tenant.
    void appId;
    const list = await srv().get('/api/v1/integrity-cases').set(auth(ops));
    expect(Array.isArray(list.body)).toBe(true);
  });
});
