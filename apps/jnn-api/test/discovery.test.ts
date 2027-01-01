import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { candidateToken, makeTestApp, staffToken, type TestContext } from './helpers';
import type { Job, WorkMode } from '../src/job-types';
import type { Requisition } from '../src/crm-types';

let ctx: TestContext;
let ops: string;
let tenantId: string;

const OPS = { email: 'ops@example.org', secret: 'pw-ops', subject: 'acct_ops' };
const ADA = { email: 'ada@example.org', secret: 'pw-ada', subject: 'acct_ada' };

const srv = (): ReturnType<typeof request> => request(ctx.app.getHttpServer() as Parameters<typeof request>[0]);
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

const PAY = {
  route: 'PERMANENT',
  worker_gross: { currency: 'GBP', unit: 'ANNUAL', basis: 'SALARY', min_minor: 4500000, max_minor: 6000000 },
  benefit_basis: 'STATUTORY_ONLY',
  benefits: [{ name: 'Workplace pension', kind: 'STATUTORY', wording: 'Subject to statutory eligibility', catalogue_revision_ref: 'B1' }],
  pay_frequency: 'MONTHLY', pay_hours_note: 'Full time 37.5h weekly', expires_at: '2027-06-05T09:00:00Z', approval_ref: 'A1', revision_ref: 'P1',
};

async function seedReqAndJob(workMode: WorkMode, contractType = 'Permanent'): Promise<{ reqId: string; jobId: string }> {
  const now = ctx.now().toISOString();
  const req: Requisition = {
    id: ctx.deps.newId('req'), product: 'JNN_R', tenantId, clientId: 'client_x', mandateId: null, roleTitle: 'Grid engineer',
    hours: 'full time', startDate: null, endDate: null, requirements: ['HV'], payBasis: 'annual', advertisedRate: null, source: 'brief',
    status: 'approved', gates: { mandateApproved: true, quoteApproved: true, rubricApproved: true, payBasisClear: true, clientCreditOk: true },
    quoteRequestId: null, rubricVersionId: null, createdAt: now, updatedAt: now, version: 1,
  };
  await ctx.repo.createRequisition(req);
  const job: Job = {
    id: ctx.deps.newId('job'), product: 'JNN_R', tenantId, requisitionId: req.id, rubricVersionId: 'rub_1', frozenHash: 'h',
    roleTitle: 'Grid engineer', summary: 'Maintain high-voltage assets (fictional)', location: 'Leeds', workMode, contractType,
    advertisedRate: null, recruiterCompany: 'JNN Workforce Solutions', status: 'live', channels: [], publishedAt: now, closedAt: null, closeReason: null, version: 1,
  };
  await ctx.repo.createJob(job);
  return { reqId: req.id, jobId: job.id };
}

async function approveArrangement(reqId: string, body: Record<string, unknown>): Promise<string> {
  const draft = await srv().post(`/api/v1/requisitions/${reqId}/work-arrangements`).set(auth(ops)).send(body);
  expect(draft.status, JSON.stringify(draft.body)).toBe(201);
  const approved = await srv().post(`/api/v1/work-arrangements/${draft.body.id}/approve`).set(auth(ops));
  expect(approved.status, JSON.stringify(approved.body)).toBe(201);
  return draft.body.id as string;
}

const onsiteLeeds = {
  workArrangement: 'ONSITE', baseRef: 'base-leeds', basePurpose: 'ATTENDANCE', publicAreaToken: 'GB-leeds',
  baseLat: 53.8008, baseLon: -1.5491, remoteTerritory: null, attendanceCadence: 'REGULAR_ONSITE', legallyApprovedLocalPolicy: 'REQUIRED_30_MILE', approvedReviewRef: 'rev1',
};

beforeEach(async () => {
  ctx = await makeTestApp([OPS, ADA]);
  const tenant = await ctx.addTenant('JNN Discovery');
  tenantId = tenant.id;
  ops = await staffToken(ctx, OPS, tenantId, 'operations_lead');
  // A NOT-CONNECTED geocoder by default; inject a fake centroid for the Leeds area token.
  ctx.deps.geocode = { connected: true, resolve: async (t: string) => (t === 'GB-leeds' ? { lat: 53.8, lon: -1.55 } : null) };
});
afterEach(async () => {
  if (ctx) await ctx.close();
});

describe('V6/V7 work arrangement, pay gating and public projection (§19)', () => {
  it('needs an approved work arrangement AND approved pay before a live projection', async () => {
    const { reqId, jobId } = await seedReqAndJob('ONSITE');
    // No work arrangement yet → blocked.
    const early = await srv().post(`/api/v1/jobs/${jobId}/projection/publish`).set(auth(ops)).send({ sector: 'energy' });
    expect(early.status).toBe(422);

    await approveArrangement(reqId, onsiteLeeds);
    // Still no pay → blocked (R-T104).
    const noPay = await srv().post(`/api/v1/jobs/${jobId}/projection/publish`).set(auth(ops)).send({ sector: 'energy' });
    expect(noPay.status).toBe(422);

    const pay = await srv().post(`/api/v1/jobs/${jobId}/pay-publication`).set(auth(ops)).send(PAY);
    expect(pay.status, JSON.stringify(pay.body)).toBe(201);
    const proj = await srv().post(`/api/v1/jobs/${jobId}/projection/publish`).set(auth(ops)).send({ sector: 'energy' });
    expect(proj.body.status).toBe('PUBLISHED');
    expect(proj.body.workArrangement).toBe('ONSITE');
  });

  it('refuses to approve a base-less remote arrangement under the 30-mile rule (core guard)', async () => {
    const { reqId } = await seedReqAndJob('REMOTE');
    const draft = await srv().post(`/api/v1/requisitions/${reqId}/work-arrangements`).set(auth(ops)).send({
      workArrangement: 'REMOTE', baseRef: null, basePurpose: 'NONE_APPROVED_ALTERNATIVE', publicAreaToken: null, baseLat: null, baseLon: null,
      remoteTerritory: 'GB', attendanceCadence: 'NO_ROUTINE_ATTENDANCE', legallyApprovedLocalPolicy: 'REQUIRED_30_MILE', approvedReviewRef: 'rev',
    });
    expect(draft.status).toBe(201); // draft is allowed
    const approve = await srv().post(`/api/v1/work-arrangements/${draft.body.id}/approve`).set(auth(ops));
    expect(approve.status).toBe(422); // the 30-mile rule needs a real base
  });

  it('rejects a pay publication missing pay or with an undisclosed basis', async () => {
    const { jobId } = await seedReqAndJob('ONSITE');
    const res = await srv().post(`/api/v1/jobs/${jobId}/pay-publication`).set(auth(ops)).send({ ...PAY, worker_gross: { ...PAY.worker_gross, basis: 'ASSIGNMENT_FUNDING' } });
    expect(res.status).toBe(422);
  });
});

describe('V6/V7 public faceted discovery (§19 JF02-JF04)', () => {
  async function publishLive(workMode: WorkMode, arrangementBody: Record<string, unknown>, sector: string): Promise<string> {
    const { reqId, jobId } = await seedReqAndJob(workMode);
    await approveArrangement(reqId, arrangementBody);
    await srv().post(`/api/v1/jobs/${jobId}/pay-publication`).set(auth(ops)).send(PAY);
    await srv().post(`/api/v1/jobs/${jobId}/projection/publish`).set(auth(ops)).send({ sector });
    return jobId;
  }

  it('returns only matching live projections and honours facets, radius and pay', async () => {
    const onsite = await publishLive('ONSITE', onsiteLeeds, 'energy');
    // A genuinely base-less remote role under a signed lawful alternative: geography is by territory, not distance.
    const remote = await publishLive('REMOTE', {
      workArrangement: 'REMOTE', baseRef: null, basePurpose: 'NONE_APPROVED_ALTERNATIVE', publicAreaToken: null, baseLat: null, baseLon: null,
      remoteTerritory: 'GB', attendanceCadence: 'NO_ROUTINE_ATTENDANCE', legallyApprovedLocalPolicy: 'APPROVED_LAWFUL_ALTERNATIVE', approvedReviewRef: 'rev2',
    }, 'finance');

    // An on-site-only facet excludes the remote role.
    const onsiteOnly = await srv().post('/public/v2/jobs/search').send({ work_arrangements: ['ONSITE'] });
    expect(onsiteOnly.body.jobs.map((j: { jobId: string }) => j.jobId)).toEqual([onsite]);

    // A Leeds 30-mile search finds the on-site Leeds role (distance computed); a base-less remote role
    // is not pulled into a geographic result unless remote is explicitly asked for.
    const near = await srv().post('/public/v2/jobs/search').send({ location_token: 'GB-leeds', radius_miles: 30 });
    expect(near.body.jobs.map((j: { jobId: string }) => j.jobId)).toEqual([onsite]);
    expect(near.body.jobs[0].distanceMiles).toBeLessThan(30);

    // Selecting REMOTE brings the base-less remote role in by territory (GB), not a fabricated distance.
    const withRemote = await srv().post('/public/v2/jobs/search').send({ location_token: 'GB-leeds', radius_miles: 30, include_remote: true, work_arrangements: ['REMOTE'] });
    expect(withRemote.body.jobs.map((j: { jobId: string }) => j.jobId)).toContain(remote);

    // A salary pay filter matches the permanent roles; undisclosed pay is refused.
    const byPay = await srv().post('/public/v2/jobs/search').send({ pay: { unit: 'ANNUAL', basis: 'SALARY', currency: 'GBP', min_minor: 4000000, max_minor: 7000000, include_undisclosed: false } });
    expect(byPay.body.jobs.length).toBe(2);
    const undisclosed = await srv().post('/public/v2/jobs/search').send({ pay: { unit: 'ANNUAL', basis: 'SALARY', currency: 'GBP', min_minor: 1, max_minor: 2, include_undisclosed: true } });
    expect(undisclosed.status).toBe(422);
  });

  it('a closed projection leaves the public board', async () => {
    const onsite = await publishLive('ONSITE', onsiteLeeds, 'energy');
    await srv().post(`/api/v1/jobs/${onsite}/projection/close`).set(auth(ops));
    const all = await srv().post('/public/v2/jobs/search').send({});
    expect(all.body.jobs.map((j: { jobId: string }) => j.jobId)).not.toContain(onsite);
  });
});

describe('V6/V7 candidate saved jobs, searches and alerts (§19 JF05)', () => {
  it('saves a job and search, creates an alert, and a one-use unsubscribe pauses it', async () => {
    const { jobId } = await seedReqAndJob('ONSITE');
    const ada = await candidateToken(ctx, ADA, tenantId);

    const saved = await srv().post('/api/v1/my/saved-jobs').set(auth(ada)).send({ jobId });
    expect(saved.status).toBe(201);
    // Saving the same job again is idempotent.
    await srv().post('/api/v1/my/saved-jobs').set(auth(ada)).send({ jobId });
    const list = await srv().get('/api/v1/my/saved-jobs').set(auth(ada));
    expect(list.body).toHaveLength(1);

    const search = await srv().post('/api/v1/my/saved-searches').set(auth(ada)).send({ work_arrangements: ['REMOTE'], contract_types: ['PERMANENT'] });
    expect(search.status).toBe(201);
    const alert = await srv().post('/api/v1/my/alerts').set(auth(ada)).send({ savedSearchId: search.body.id, channel: 'EMAIL', frequency: 'DAILY' });
    expect(alert.body.status).toBe('ACTIVE');

    const unsub = await srv().get(`/public/v2/unsubscribe?token=${alert.body.unsubscribeToken}`);
    expect(unsub.body.unsubscribed).toBe(true);
    const after = await srv().get('/api/v1/my/alerts').set(auth(ada));
    expect(after.body[0].status).toBe('UNSUBSCRIBED');
  });

  it('refuses a saved search that carries a full postcode (coarse location only)', async () => {
    const ada = await candidateToken(ctx, ADA, tenantId);
    const res = await srv().post('/api/v1/my/saved-searches').set(auth(ada)).send({ location_token: 'LS1 4DY', radius_miles: 30 });
    expect(res.status).toBe(422); // a space/postcode fails the coarse-token pattern
  });
});
