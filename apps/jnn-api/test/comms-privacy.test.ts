import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { candidateToken, makeTestApp, staffToken, type TestContext } from './helpers';
import type { Application } from '../src/job-types';

let ctx: TestContext;

const OPS = { email: 'ops@example.org', secret: 'pw-ops', subject: 'acct_ops' };
const DPO = { email: 'dpo@example.org', secret: 'pw-dpo', subject: 'acct_dpo' };
const ADA = { email: 'ada@example.org', secret: 'pw-ada', subject: 'acct_ada' };
const BEN = { email: 'ben@example.org', secret: 'pw-ben', subject: 'acct_ben' };

const srv = (): ReturnType<typeof request> => request(ctx.app.getHttpServer() as Parameters<typeof request>[0]);
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

const commandBody = (idempotencyKey: string) => ({
  recipientRef: 'rcpt_ada', threadId: 'thread_1', subjectRef: 'subj_ada', purpose: 'APPLICATION_RECEIPT',
  channel: 'EMAIL', templateId: 'tmpl_receipt', templateVersion: 'v1', eventId: `evt_${idempotencyKey}`,
  idempotencyKey, policyRef: 'policy_1', deliveryDeadline: '2027-02-01T00:00:00.000Z',
});

beforeEach(async () => {
  ctx = await makeTestApp([OPS, DPO, ADA, BEN]);
});
afterEach(async () => {
  if (ctx) await ctx.close();
});

describe('shared comms gateway (R34)', () => {
  it('accepts a JNN_R command into the sandbox outbox, queued (no live provider)', async () => {
    const tenant = await ctx.addTenant('JNN A');
    const ops = await staffToken(ctx, OPS, tenant.id, 'operations_lead');
    const res = await srv().post('/api/v1/comms/commands').set(auth(ops)).send(commandBody('idem-1'));
    expect(res.status).toBe(201);
    expect(res.body.product).toBe('JNN_R');
    expect(res.body.status).toBe('queued'); // NOT-CONNECTED: nothing recorded as delivered
    expect(res.body.providerRef).toBeNull();
  });

  it('is idempotent on the idempotency key within the tenant', async () => {
    const tenant = await ctx.addTenant('JNN A');
    const ops = await staffToken(ctx, OPS, tenant.id, 'operations_lead');
    const a = await srv().post('/api/v1/comms/commands').set(auth(ops)).send(commandBody('idem-2'));
    const b = await srv().post('/api/v1/comms/commands').set(auth(ops)).send(commandBody('idem-2'));
    expect(a.status).toBe(201);
    expect(b.body.id).toBe(a.body.id);
  });

  it('a candidate cannot send a comms command', async () => {
    const tenant = await ctx.addTenant('JNN A');
    const ada = await candidateToken(ctx, ADA, tenant.id);
    const res = await srv().post('/api/v1/comms/commands').set(auth(ada)).send(commandBody('idem-3'));
    expect(res.status).toBe(403);
  });

  it('one tenant never sees another tenant\u2019s comms', async () => {
    const tenantA = await ctx.addTenant('JNN A');
    const tenantB = await ctx.addTenant('JNN B');
    const opsA = await staffToken(ctx, OPS, tenantA.id, 'operations_lead');
    const opsB = await staffToken(ctx, BEN, tenantB.id, 'operations_lead');
    await srv().post('/api/v1/comms/commands').set(auth(opsA)).send(commandBody('idem-a'));
    const listB = await srv().get('/api/v1/comms/messages').set(auth(opsB));
    expect(listB.body).toHaveLength(0);
  });

  it('records a provider delivery receipt (status only)', async () => {
    const tenant = await ctx.addTenant('JNN A');
    const ops = await staffToken(ctx, OPS, tenant.id, 'operations_lead');
    const msg = await srv().post('/api/v1/comms/commands').set(auth(ops)).send(commandBody('idem-4'));
    const rec = await srv().post(`/api/v1/comms/messages/${msg.body.id}/receipt`).set(auth(ops)).send({ status: 'delivered' });
    expect(rec.body.status).toBe('delivered');
  });
});

describe('privacy / DSAR (annex §8)', () => {
  it('a candidate raises an erasure; the DPO actions it and access is suspended', async () => {
    const tenant = await ctx.addTenant('JNN A');
    const ada = await candidateToken(ctx, ADA, tenant.id);
    const dpo = await staffToken(ctx, DPO, tenant.id, 'data_protection_lead');
    const raised = await srv().post('/api/v1/my/privacy-requests').set(auth(ada)).send({ type: 'ERASURE' });
    expect(raised.body.status).toBe('open');

    const queue = await srv().get('/api/v1/privacy-requests').set(auth(dpo));
    expect(queue.body).toHaveLength(1);
    const resolved = await srv().post(`/api/v1/privacy-requests/${raised.body.id}/resolve`).set(auth(dpo)).send({ legalHold: false, scope: 'candidate record', note: 'actioned' });
    expect(resolved.body.status).toBe('actioned');
    const membership = await ctx.repo.findMembership(ADA.subject, tenant.id);
    expect(membership?.status).toBe('suspended');
  });

  it('a legal hold refuses erasure and keeps access (statutory retention)', async () => {
    const tenant = await ctx.addTenant('JNN A');
    const ada = await candidateToken(ctx, ADA, tenant.id);
    const dpo = await staffToken(ctx, DPO, tenant.id, 'data_protection_lead');
    const raised = await srv().post('/api/v1/my/privacy-requests').set(auth(ada)).send({ type: 'ERASURE' });
    const resolved = await srv().post(`/api/v1/privacy-requests/${raised.body.id}/resolve`).set(auth(dpo)).send({ legalHold: true, scope: 'under hold', note: 'statutory retention' });
    expect(resolved.body.status).toBe('refused_legal_hold');
    const membership = await ctx.repo.findMembership(ADA.subject, tenant.id);
    expect(membership?.status).toBe('active');
  });

  it('a candidate sees only their own privacy requests', async () => {
    const tenant = await ctx.addTenant('JNN A');
    const ada = await candidateToken(ctx, ADA, tenant.id);
    const ben = await candidateToken(ctx, BEN, tenant.id);
    await srv().post('/api/v1/my/privacy-requests').set(auth(ada)).send({ type: 'ACCESS' });
    const mineBen = await srv().get('/api/v1/my/privacy-requests').set(auth(ben));
    expect(mineBen.body).toHaveLength(0);
  });
});

describe('assessment challenges', () => {
  async function seedApplication(tenantId: string, subject: string, membershipId: string): Promise<string> {
    const now = new Date().toISOString();
    const app: Application = {
      id: ctx.deps.newId('app'), product: 'JNN_R', tenantId, jobId: ctx.deps.newId('job'), requisitionId: ctx.deps.newId('req'),
      subject, membershipId, stage: 'HUMAN_REVIEW_PENDING', intakeMode: 'full', accessibilitySupportRequested: false,
      noticeVersion: 'v1', uploadTokenRef: 'up', receiptRef: 're', submittedAt: now, createdAt: now, updatedAt: now, version: 1,
    };
    await ctx.repo.createApplication(app);
    return app.id;
  }

  it('a candidate challenges a criterion on their own application; staff review it', async () => {
    const tenant = await ctx.addTenant('JNN A');
    const ada = await candidateToken(ctx, ADA, tenant.id);
    const ops = await staffToken(ctx, OPS, tenant.id, 'operations_lead');
    const membership = await ctx.repo.findMembership(ADA.subject, tenant.id);
    const appId = await seedApplication(tenant.id, ADA.subject, membership!.id);

    const raised = await srv().post(`/api/v1/my/applications/${appId}/challenges`).set(auth(ada)).send({ criterionRef: 'comp1', detail: 'I believe my evidence was not considered.' });
    expect(raised.status).toBe(201);
    expect(raised.body.status).toBe('open');

    const reviewed = await srv().post(`/api/v1/challenges/${raised.body.id}/review`).set(auth(ops)).send({ note: 'Re-reviewed; criterion stands with a note.' });
    expect(reviewed.body.status).toBe('reviewed');
  });

  it('a candidate cannot challenge another candidate\u2019s application', async () => {
    const tenant = await ctx.addTenant('JNN A');
    const ada = await candidateToken(ctx, ADA, tenant.id);
    const benMembership = await candidateToken(ctx, BEN, tenant.id).then(() => ctx.repo.findMembership(BEN.subject, tenant.id));
    const appId = await seedApplication(tenant.id, BEN.subject, benMembership!.id);
    const res = await srv().post(`/api/v1/my/applications/${appId}/challenges`).set(auth(ada)).send({ criterionRef: 'comp1', detail: 'not mine' });
    expect(res.status).toBe(404);
  });
});
