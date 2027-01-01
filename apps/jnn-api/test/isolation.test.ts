import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { candidateToken, makeTestApp, staffToken, type TestContext } from './helpers';
import type { Application, Job } from '../src/job-types';
import type { Requisition } from '../src/crm-types';

/**
 * Tenant and subject isolation for the JNN-R v5/v7 routes (CLAUDE.md rule 7, R-T19/R-T33).
 * Staff in one tenant must never reach another tenant's records (a cross-tenant hit is the same
 * 404 as a genuine miss), and a candidate must never reach another candidate's records.
 */

let ctx: TestContext;
let tenantA: string;
let tenantB: string;
let opsA: string;
let opsB: string;

const OPSA = { email: 'ops-a@example.org', secret: 'pw-a', subject: 'acct_ops_a' };
const OPSB = { email: 'ops-b@example.org', secret: 'pw-b', subject: 'acct_ops_b' };
const ADA = { email: 'ada@example.org', secret: 'pw-ada', subject: 'acct_ada' };
const BEN = { email: 'ben@example.org', secret: 'pw-ben', subject: 'acct_ben' };

const srv = (): ReturnType<typeof request> => request(ctx.app.getHttpServer() as Parameters<typeof request>[0]);
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

async function seedAppInTenantA(subject: string): Promise<{ reqId: string; appId: string; jobId: string }> {
  const now = ctx.now().toISOString();
  const req: Requisition = {
    id: ctx.deps.newId('req'), product: 'JNN_R', tenantId: tenantA, clientId: 'c', mandateId: null, roleTitle: 'Role', hours: 'ft',
    startDate: null, endDate: null, requirements: [], payBasis: 'annual', advertisedRate: null, source: 's', status: 'approved',
    gates: { mandateApproved: true, quoteApproved: true, rubricApproved: true, payBasisClear: true, clientCreditOk: true },
    quoteRequestId: null, rubricVersionId: null, createdAt: now, updatedAt: now, version: 1,
  };
  await ctx.repo.createRequisition(req);
  const job: Job = {
    id: ctx.deps.newId('job'), product: 'JNN_R', tenantId: tenantA, requisitionId: req.id, rubricVersionId: 'r', frozenHash: 'h',
    roleTitle: 'Role', summary: 'x', location: 'Leeds', workMode: 'ONSITE', contractType: 'Permanent', advertisedRate: null,
    recruiterCompany: 'JNN Workforce Solutions', status: 'live', channels: [], publishedAt: now, closedAt: null, closeReason: null, version: 1,
  };
  await ctx.repo.createJob(job);
  const app: Application = {
    id: ctx.deps.newId('app'), product: 'JNN_R', tenantId: tenantA, jobId: job.id, requisitionId: req.id, subject,
    membershipId: ctx.deps.newId('mem'), stage: 'TESTS_IN_PROGRESS', intakeMode: 'full', accessibilitySupportRequested: false,
    noticeVersion: 'v1', uploadTokenRef: 'u', receiptRef: 'r', submittedAt: now, createdAt: now, updatedAt: now, version: 1,
  };
  await ctx.repo.createApplication(app);
  return { reqId: req.id, appId: app.id, jobId: job.id };
}

beforeEach(async () => {
  ctx = await makeTestApp([OPSA, OPSB, ADA, BEN]);
  tenantA = (await ctx.addTenant('Tenant A')).id;
  tenantB = (await ctx.addTenant('Tenant B')).id;
  opsA = await staffToken(ctx, OPSA, tenantA, 'operations_lead');
  opsB = await staffToken(ctx, OPSB, tenantB, 'operations_lead');
});
afterEach(async () => {
  if (ctx) await ctx.close();
});

describe('cross-tenant isolation of JNN-R v5/v7 routes', () => {
  it('a staff actor in tenant B cannot act on tenant A requisitions, applications or cases', async () => {
    const { reqId, appId } = await seedAppInTenantA('acct_ada');

    // §16 route approval / §19 work arrangement on tenant A's requisition → 404 for tenant B.
    expect((await srv().post(`/api/v1/requisitions/${reqId}/route-approval`).set(auth(opsB)).send({ route: 'PERMANENT_EXTERNAL_INTRODUCTION', employingEntityRef: 'e', salaryPence: 1, currency: 'GBP', feeBps: 1500 })).status).toBe(404);
    expect((await srv().post(`/api/v1/requisitions/${reqId}/work-arrangements`).set(auth(opsB)).send({ workArrangement: 'ONSITE', baseRef: 'b', basePurpose: 'ATTENDANCE', publicAreaToken: 'GB-x', baseLat: 53, baseLon: -1, remoteTerritory: null, attendanceCadence: 'REGULAR_ONSITE', legallyApprovedLocalPolicy: 'REQUIRED_30_MILE', approvedReviewRef: 'r' })).status).toBe(404);

    // §17 local case / §18 integrity case on tenant A's application → 404 for tenant B.
    expect((await srv().post(`/api/v1/applications/${appId}/local-cases`).set(auth(opsB)).send({ distanceMetres: '1000', uncertaintyMetres: '0' })).status).toBe(404);
    expect((await srv().post(`/api/v1/applications/${appId}/integrity-cases`).set(auth(opsB)).send({ attemptRef: 'a' })).status).toBe(404);
    expect((await srv().get(`/api/v1/applications/${appId}/local-status`).set(auth(opsB))).status).toBe(404);

    // But tenant A's own staff can (sanity: the records really exist).
    expect((await srv().post(`/api/v1/applications/${appId}/integrity-cases`).set(auth(opsA)).send({ attemptRef: 'a' })).status).toBe(201);
  });

  it('a tenant-scoped list never leaks another tenant rows', async () => {
    await seedAppInTenantA('acct_ada');
    await srv().post(`/api/v1/applications/${(await seedAppInTenantA('acct_ada')).appId}/integrity-cases`).set(auth(opsA)).send({ attemptRef: 'a' });
    // Tenant B sees no integrity cases.
    const listB = await srv().get('/api/v1/integrity-cases').set(auth(opsB));
    expect(listB.body).toEqual([]);
  });
});

describe('subject isolation of candidate routes', () => {
  it("a candidate cannot save or act against another candidate's records", async () => {
    const ada = await candidateToken(ctx, ADA, tenantA);
    const ben = await candidateToken(ctx, BEN, tenantA);

    // Ada saves a job; Ben's saved list stays empty (subject-scoped).
    await srv().post('/api/v1/my/saved-jobs').set(auth(ada)).send({ jobId: 'job_any' });
    expect((await srv().get('/api/v1/my/saved-jobs').set(auth(ben))).body).toEqual([]);

    // Ben cannot create an alert on Ada's saved search.
    const adaSearch = await srv().post('/api/v1/my/saved-searches').set(auth(ada)).send({ work_arrangements: ['REMOTE'] });
    const crossAlert = await srv().post('/api/v1/my/alerts').set(auth(ben)).send({ savedSearchId: adaSearch.body.id, channel: 'EMAIL', frequency: 'DAILY' });
    expect(crossAlert.status).toBe(403);
  });
});
