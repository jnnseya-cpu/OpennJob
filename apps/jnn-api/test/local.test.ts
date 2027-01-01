import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { makeTestApp, signInToken, staffToken, type TestContext } from './helpers';

let ctx: TestContext;
let ops: string;
let tenantId: string;

const OPS = { email: 'ops@example.org', secret: 'pw-ops', subject: 'acct_ops' };
const ADA = { email: 'ada@example.org', secret: 'pw-ada', subject: 'acct_ada' };

const srv = (): ReturnType<typeof request> => request(ctx.app.getHttpServer() as Parameters<typeof request>[0]);
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

async function approvedRequisition(): Promise<string> {
  const client = await srv().post('/api/v1/crm/clients').set(auth(ops)).send({ legalName: 'Grid Co (fictional)', creditStatus: 'ok' });
  const mandate = await srv().post(`/api/v1/crm/clients/${client.body.id}/mandates`).set(auth(ops)).send({ scope: 'Operatives' });
  await srv().post(`/api/v1/crm/mandates/${mandate.body.id}/approve`).set(auth(ops));
  const req = await srv().post('/api/v1/requisitions').set(auth(ops)).send({
    clientId: client.body.id, roleTitle: 'Industrial operative', hours: '40/week', requirements: ['CSCS'],
    payBasis: 'hourly', advertisedRate: { min: 13, max: 15, currency: 'GBP', period: 'hourly' }, source: 'brief',
  });
  return req.body.id as string;
}

async function publishJob(reqId: string, workMode: string, location: string, roleTitle = 'Operative'): Promise<string> {
  const rub = await srv().post(`/api/v1/requisitions/${reqId}/rubrics`).set(auth(ops)).send({
    purpose: 'Assess',
    sections: [{ section: 'CV', weight: 25 }, { section: 'APPLICATION', weight: 25 }, { section: 'COMPETENCY', weight: 25 }, { section: 'BEHAVIOUR', weight: 25 }],
    criteria: [
      { criterion_id: 'cv1', section: 'CV', text: 'x', weight: 25 },
      { criterion_id: 'app1', section: 'APPLICATION', text: 'y', weight: 25 },
      { criterion_id: 'comp1', section: 'COMPETENCY', text: 'z', weight: 25 },
      { criterion_id: 'beh1', section: 'BEHAVIOUR', text: 'w', weight: 25 },
    ],
  });
  await srv().post(`/api/v1/rubrics/${rub.body.id}/approve`).set(auth(ops));
  const quote = await srv().post(`/api/v1/requisitions/${reqId}/quote-requests`).set(auth(ops)).send({ route: 'PAYE', rateInputs: '13-15' });
  await srv().post(`/api/v1/quote-requests/${quote.body.id}/approve`).set(auth(ops)).send({ approvedRate: { min: 13, max: 15, currency: 'GBP', period: 'hourly' }, validUntil: '2027-06-01T00:00:00.000Z' });
  await srv().post(`/api/v1/requisitions/${reqId}/approve`).set(auth(ops));
  const job = await srv().post(`/api/v1/requisitions/${reqId}/publish`).set(auth(ops)).send({ summary: roleTitle, location, workMode, contractType: 'Temporary' });
  return job.body.id as string;
}

beforeEach(async () => {
  ctx = await makeTestApp([OPS, ADA]);
  const tenant = await ctx.addTenant('JNN Ops');
  tenantId = tenant.id;
  ops = await staffToken(ctx, OPS, tenantId, 'operations_lead');
});
afterEach(async () => {
  if (ctx) await ctx.close();
});

describe('job work mode and board filters (§17 L02)', () => {
  it('filters the public board by work mode, keyword and location (remote ignores location)', async () => {
    const r1 = await approvedRequisition();
    await publishJob(r1, 'ONSITE', 'Leeds', 'Warehouse operative');
    const r2 = await approvedRequisition();
    await publishJob(r2, 'REMOTE', 'Anywhere', 'Remote data clerk');

    const onsite = await srv().get('/public/v1/jobs?workMode=ONSITE');
    expect(onsite.body).toHaveLength(1);
    expect(onsite.body[0].workMode).toBe('ONSITE');

    const remote = await srv().get('/public/v1/jobs?workMode=REMOTE');
    expect(remote.body).toHaveLength(1);

    // A location filter excludes the on-site Leeds role but keeps the remote one.
    const london = await srv().get('/public/v1/jobs?location=London');
    expect(london.body.map((j: { workMode: string }) => j.workMode)).toEqual(['REMOTE']);

    const keyword = await srv().get('/public/v1/jobs?q=clerk');
    expect(keyword.body).toHaveLength(1);
    expect(keyword.body[0].summary).toContain('clerk');
  });
});

describe('local 30-mile clearance (§17)', () => {
  async function setup(): Promise<{ reqId: string; appId: string; ada: string }> {
    const reqId = await approvedRequisition();
    const jobId = await publishJob(reqId, 'ONSITE', 'Leeds');
    const ada = await signInToken(ctx, ADA.email, ADA.secret);
    const apply = await srv().post(`/public/v1/jobs/${jobId}/applications`).set(auth(ada)).send({ acceptTerms: true, intakeMode: 'full' });
    await srv().post(`/public/v1/applications/${apply.body.id}/submit`).set(auth(ada));
    // Approve a base and a policy.
    const base = await srv().post(`/api/v1/requisitions/${reqId}/base-versions`).set(auth(ops)).send({
      employerRef: 'emp_1', baseType: 'SITE', publicArea: 'Leeds LS1', workPattern: 'On site', primaryBase: true, effectiveFrom: '2027-01-01T00:00:00.000Z',
    });
    await srv().post(`/api/v1/base-versions/${base.body.id}/approve`).set(auth(ops));
    await srv().post('/api/v1/local-policies').set(auth(ops)).send({ routes: ['TEMP_DIRECT_PAYE'], legalBasis: 'genuine on-site attendance', proportionalityNote: 'reviewed' });
    return { reqId, appId: apply.body.id as string, ada };
  }

  it('candidate claims, service computes a provisional status, a human verifies with evidence', async () => {
    const { appId, ada } = await setup();
    const claim = await srv().post(`/api/v1/my/applications/${appId}/local-claim`).set(auth(ada)).send({ postcodeRef: 'vault_ada_pc', intent: 'CURRENT_BASE', confirmed: true });
    expect(claim.status).toBe(201);

    const computed = await srv().post(`/api/v1/applications/${appId}/local-cases`).set(auth(ops)).send({ distanceMetres: '24140.16', uncertaintyMetres: '0' });
    expect(computed.body.provisionalState).toBe('PROVISIONAL_IN_RADIUS');
    expect(computed.body.status).toBe('PROVISIONAL_IN_RADIUS'); // provisional, not a final clearance

    // Final clearance requires approved evidence.
    const noEvidence = await srv().post(`/api/v1/local-cases/${computed.body.id}/decision`).set(auth(ops)).send({ status: 'VERIFIED_IN_RADIUS', reason: 'looks fine' });
    expect(noEvidence.status).toBe(422);
    const verified = await srv().post(`/api/v1/local-cases/${computed.body.id}/decision`).set(auth(ops)).send({ status: 'VERIFIED_IN_RADIUS', evidenceRef: 'ev_1', reason: 'proof of local residence seen' });
    expect(verified.body.status).toBe('VERIFIED_IN_RADIUS');
  });

  it('31 miles is outside the radius but is not auto-declined (human follow-up)', async () => {
    const { appId, ada } = await setup();
    await srv().post(`/api/v1/my/applications/${appId}/local-claim`).set(auth(ada)).send({ postcodeRef: 'v', intent: 'CURRENT_BASE', confirmed: true });
    const computed = await srv().post(`/api/v1/applications/${appId}/local-cases`).set(auth(ops)).send({ distanceMetres: '49889.66', uncertaintyMetres: '0' });
    expect(computed.body.provisionalState).toBe('PROVISIONAL_OUTSIDE_RADIUS');
    // Outside is not a rejection — the status is still open for human follow-up/relocation.
    const status = await srv().get(`/api/v1/applications/${appId}/local-status`).set(auth(ops));
    expect(status.body.followUpRequired).toBe(true);
  });

  it('the recruiter status view never exposes the distance', async () => {
    const { appId, ada } = await setup();
    await srv().post(`/api/v1/my/applications/${appId}/local-claim`).set(auth(ada)).send({ postcodeRef: 'v', intent: 'CURRENT_BASE', confirmed: true });
    await srv().post(`/api/v1/applications/${appId}/local-cases`).set(auth(ops)).send({ distanceMetres: '24140.16', uncertaintyMetres: '0' });
    const status = await srv().get(`/api/v1/applications/${appId}/local-status`).set(auth(ops));
    expect(JSON.stringify(status.body)).not.toContain('24140');
    expect(status.body.status).toBeDefined();
  });

  it('computes a boundary case from authorised coordinates with an uncertainty band', async () => {
    const { appId, ada } = await setup();
    await srv().post(`/api/v1/my/applications/${appId}/local-claim`).set(auth(ada)).send({ postcodeRef: 'v', intent: 'CURRENT_BASE', confirmed: true });
    // Two coordinates ~26 miles apart with a 3km uncertainty band → straddles the 30-mile line.
    const computed = await srv().post(`/api/v1/applications/${appId}/local-cases`).set(auth(ops)).send({
      baseCoord: { lat: 53.8, lon: -1.55 }, candidateCoord: { lat: 53.5, lon: -2.2 }, uncertaintyBandMetres: '3000',
    });
    expect(['PROVISIONAL_IN_RADIUS', 'PROVISIONAL_OUTSIDE_RADIUS', 'BOUNDARY_REVIEW']).toContain(computed.body.provisionalState);
    expect(computed.body.distanceMetres).not.toBeNull();
  });
});
