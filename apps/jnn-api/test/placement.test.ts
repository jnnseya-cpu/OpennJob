import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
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
  sections: [ { section: 'CV', weight: 25 }, { section: 'APPLICATION', weight: 25 }, { section: 'COMPETENCY', weight: 35 }, { section: 'BEHAVIOUR', weight: 15 } ],
  criteria: [
    { criterion_id: 'cv1', section: 'CV', text: 'Relevant recent experience', weight: 25 },
    { criterion_id: 'app1', section: 'APPLICATION', text: 'Completeness of answers', weight: 25 },
    { criterion_id: 'comp1', section: 'COMPETENCY', text: 'Quality-exception handling', weight: 35 },
    { criterion_id: 'beh1', section: 'BEHAVIOUR', text: 'Following an authorised instruction', weight: 15 },
  ],
};

async function approvedRequisition(): Promise<{ reqId: string; quoteId: string }> {
  const client = await srv().post('/api/v1/crm/clients').set(auth(ops)).send({ legalName: 'Grid Co (fictional)', creditStatus: 'ok' });
  const mandate = await srv().post(`/api/v1/crm/clients/${client.body.id}/mandates`).set(auth(ops)).send({ scope: 'Operatives' });
  await srv().post(`/api/v1/crm/mandates/${mandate.body.id}/approve`).set(auth(ops));
  const req = await srv().post('/api/v1/requisitions').set(auth(ops)).send({
    clientId: client.body.id, roleTitle: 'Industrial operative', hours: '40/week', requirements: ['CSCS awareness'],
    payBasis: 'hourly', advertisedRate: { min: 13, max: 15, currency: 'GBP', period: 'hourly' }, source: 'client brief',
  });
  const reqId = req.body.id as string;
  const rub = await srv().post(`/api/v1/requisitions/${reqId}/rubrics`).set(auth(ops)).send(RUBRIC);
  await srv().post(`/api/v1/rubrics/${rub.body.id}/approve`).set(auth(ops));
  const quote = await srv().post(`/api/v1/requisitions/${reqId}/quote-requests`).set(auth(ops)).send({ route: 'PAYE', rateInputs: '13-15' });
  await srv().post(`/api/v1/quote-requests/${quote.body.id}/approve`).set(auth(ops)).send({ approvedRate: { min: 13, max: 15, currency: 'GBP', period: 'hourly' }, validUntil: '2027-06-01T00:00:00.000Z' });
  await srv().post(`/api/v1/requisitions/${reqId}/approve`).set(auth(ops));
  return { reqId, quoteId: quote.body.id as string };
}

async function submittedApplication(reqId: string, token: string): Promise<string> {
  const job = await srv().post(`/api/v1/requisitions/${reqId}/publish`).set(auth(ops)).send({ summary: 'Operative', location: 'Leeds', workMode: 'ONSITE', contractType: 'Temporary' });
  const apply = await srv().post(`/public/v1/jobs/${job.body.id}/applications`).set(auth(token)).send({ acceptTerms: true, intakeMode: 'full' });
  await srv().post(`/public/v1/applications/${apply.body.id}/submit`).set(auth(token));
  return apply.body.id as string;
}

async function mark(appId: string, criterionId: string, band: number): Promise<void> {
  await srv().post(`/api/v1/applications/${appId}/marks`).set(auth(ops)).send({ criterionId, status: 'ASSESSED', band, reason: 'reviewed', sourceRefs: [{ revision_id: `rev_${criterionId}`, locator: 'l' }] });
}

const PRE_STAGES = ['INTAKE_VALIDATION', 'CV_AND_APPLICATION_ASSESSMENT', 'ASSESSMENT_PLAN_ASSIGNED', 'TESTS_INVITED', 'TESTS_IN_PROGRESS', 'TESTS_SUBMITTED', 'TEST_MARKING_REVIEW', 'PREINTERVIEW_PACKET_READY'];
const POST_INTERVIEW = ['HUMAN_INTERVIEW_COMPLETED', 'INTERVIEW_SCORECARD_REVIEW', 'HUMAN_FINAL_DECISION'];

async function advance(appId: string, stages: string[]): Promise<void> {
  for (const to of stages) {
    const res = await srv().post(`/api/v1/applications/${appId}/stage`).set(auth(ops)).send({ to });
    expect(res.status).toBe(201);
  }
}

/** Drive an application from submitted to HUMAN_FINAL_DECISION (interview approved + completed). */
async function toFinalDecision(appId: string, candidate: string): Promise<void> {
  await mark(appId, 'cv1', 3); await mark(appId, 'app1', 4); await mark(appId, 'comp1', 3); await mark(appId, 'beh1', 2);
  await srv().post(`/api/v1/applications/${appId}/composite-assessments`).set(auth(ops));
  await advance(appId, PRE_STAGES);
  const packet = await srv().post(`/api/v1/applications/${appId}/interview-recommendations`).set(auth(ops));
  const appNow = await srv().get(`/api/v1/my/applications/${appId}`).set(auth(candidate));
  await srv().post(`/api/v1/applications/${appId}/decisions`).set(auth(ops)).send({
    decision: 'HUMAN_INTERVIEW_APPROVED', reason: 'Strong evidence; proceed to interview.', packetId: packet.body.id, packetInputHash: packet.body.inputHash, expectedVersion: appNow.body.version,
  });
  await srv().post(`/api/v1/applications/${appId}/interviews`).set(auth(ops)).send({ kind: 'internal_recruiter', slot: '2027-02-01T10:00:00.000Z', participants: ['panel'] });
  await advance(appId, POST_INTERVIEW);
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

describe('JNN-R offers, placement handoff and assignment (R06/R07)', () => {
  it('full path: offer → accept → manual handoff → employer readiness → start → redeploy', async () => {
    const { reqId, quoteId } = await approvedRequisition();
    const ada = await signInToken(ctx, ADA.email, ADA.secret);
    const appId = await submittedApplication(reqId, ada);
    await toFinalDecision(appId, ada);

    const offer = await srv().post(`/api/v1/applications/${appId}/offers`).set(auth(ops)).send({ route: 'DIRECT_PAYE_SUPPLY', quoteId, startDate: '2027-03-01', kidRef: 'kid_1', rateNote: 'PAYE 13-15/hr' });
    expect(offer.status).toBe(201);
    const accept = await srv().post(`/api/v1/my/applications/${appId}/offer/accept`).set(auth(ada));
    expect(accept.status).toBe(201);
    expect(accept.body.status).toBe('accepted');

    const handoff = await srv().post(`/api/v1/applications/${appId}/placement-handoff`).set(auth(ops)).send({ channel: 'manual' });
    expect(handoff.status).toBe(201);
    expect(handoff.body.status).toBe('awaiting_employer_receipt');
    // Idempotent: a duplicate handoff returns the same intent (R-T42).
    const again = await srv().post(`/api/v1/applications/${appId}/placement-handoff`).set(auth(ops)).send({ channel: 'manual' });
    expect(again.body.id).toBe(handoff.body.id);

    // No actual start until the employer confirms READY_TO_START.
    const early = await srv().post(`/api/v1/applications/${appId}/start`).set(auth(ops)).send({ effectiveDate: '2027-03-01' });
    expect(early.status).toBe(422);

    await srv().post(`/api/v1/applications/${appId}/placement-readiness`).set(auth(ops)).send({ accepted: true, readiness: 'READY_TO_START' });
    const start = await srv().post(`/api/v1/applications/${appId}/start`).set(auth(ops)).send({ effectiveDate: '2027-03-01' });
    expect(start.status).toBe(201);
    const appActive = await srv().get(`/api/v1/my/applications/${appId}`).set(auth(ada));
    expect(appActive.body.stage).toBe('ASSIGNMENT_ACTIVE');

    const redeploy = await srv().post(`/api/v1/applications/${appId}/assignment`).set(auth(ops)).send({ to: 'AVAILABLE_FOR_REDEPLOY' });
    expect(redeploy.body.stage).toBe('AVAILABLE_FOR_REDEPLOY');
  });

  it('R-T42: an offer must use an approved, unexpired quote', async () => {
    const { reqId } = await approvedRequisition();
    const ada = await signInToken(ctx, ADA.email, ADA.secret);
    const appId = await submittedApplication(reqId, ada);
    await toFinalDecision(appId, ada);
    const res = await srv().post(`/api/v1/applications/${appId}/offers`).set(auth(ops)).send({ route: 'DIRECT_PAYE_SUPPLY', quoteId: 'quote_missing', startDate: '2027-03-01', kidRef: 'kid_1', rateNote: 'r' });
    expect(res.status).toBe(422);
  });

  it('the VERYX bridge is off: a bridge handoff is refused, manual works', async () => {
    const { reqId, quoteId } = await approvedRequisition();
    const ada = await signInToken(ctx, ADA.email, ADA.secret);
    const appId = await submittedApplication(reqId, ada);
    await toFinalDecision(appId, ada);
    await srv().post(`/api/v1/applications/${appId}/offers`).set(auth(ops)).send({ route: 'DIRECT_PAYE_SUPPLY', quoteId, startDate: '2027-03-01', kidRef: 'kid_1', rateNote: 'r' });
    await srv().post(`/api/v1/my/applications/${appId}/offer/accept`).set(auth(ada));
    const bridge = await srv().post(`/api/v1/applications/${appId}/placement-handoff`).set(auth(ops)).send({ channel: 'veryx_bridge' });
    expect(bridge.status).toBe(422);
  });

  it('R-T42: no double-fill — a second candidate cannot start the same requisition while one is active', async () => {
    const { reqId, quoteId } = await approvedRequisition();
    const ada = await signInToken(ctx, ADA.email, ADA.secret);
    const ben = await signInToken(ctx, BEN.email, BEN.secret);
    const appA = await submittedApplication(reqId, ada);
    const appB = await submittedApplication(reqId, ben);

    // Drive A to an active assignment.
    await toFinalDecision(appA, ada);
    await srv().post(`/api/v1/applications/${appA}/offers`).set(auth(ops)).send({ route: 'DIRECT_PAYE_SUPPLY', quoteId, startDate: '2027-03-01', kidRef: 'kid_a', rateNote: 'r' });
    await srv().post(`/api/v1/my/applications/${appA}/offer/accept`).set(auth(ada));
    await srv().post(`/api/v1/applications/${appA}/placement-handoff`).set(auth(ops)).send({ channel: 'manual' });
    await srv().post(`/api/v1/applications/${appA}/placement-readiness`).set(auth(ops)).send({ accepted: true, readiness: 'READY_TO_START' });
    await srv().post(`/api/v1/applications/${appA}/start`).set(auth(ops)).send({ effectiveDate: '2027-03-01' });

    // B is offered and accepts, but the handoff is refused: the requisition is filled.
    await toFinalDecision(appB, ben);
    await srv().post(`/api/v1/applications/${appB}/offers`).set(auth(ops)).send({ route: 'DIRECT_PAYE_SUPPLY', quoteId, startDate: '2027-03-01', kidRef: 'kid_b', rateNote: 'r' });
    await srv().post(`/api/v1/my/applications/${appB}/offer/accept`).set(auth(ben));
    const handoffB = await srv().post(`/api/v1/applications/${appB}/placement-handoff`).set(auth(ops)).send({ channel: 'manual' });
    expect(handoffB.status).toBe(409); // no double-fill
  });

  it('pilot report keeps candidates, placements and deployed workers separate and shows no applicant billing', async () => {
    const { reqId, quoteId } = await approvedRequisition();
    const ada = await signInToken(ctx, ADA.email, ADA.secret);
    const appId = await submittedApplication(reqId, ada);
    await toFinalDecision(appId, ada);
    await srv().post(`/api/v1/applications/${appId}/offers`).set(auth(ops)).send({ route: 'DIRECT_PAYE_SUPPLY', quoteId, startDate: '2027-03-01', kidRef: 'kid_1', rateNote: 'r' });
    await srv().post(`/api/v1/my/applications/${appId}/offer/accept`).set(auth(ada));
    await srv().post(`/api/v1/applications/${appId}/placement-handoff`).set(auth(ops)).send({ channel: 'manual' });
    await srv().post(`/api/v1/applications/${appId}/placement-readiness`).set(auth(ops)).send({ accepted: true, readiness: 'READY_TO_START' });
    await srv().post(`/api/v1/applications/${appId}/start`).set(auth(ops)).send({ effectiveDate: '2027-03-01' });

    const report = await srv().get('/api/v1/reports/pilot').set(auth(ops));
    expect(report.status).toBe(200);
    expect(report.body.distinctCandidates).toBe(1);
    expect(report.body.deployedWorkers).toBe(1);
    expect(report.body.applicantBillingEver).toBe(false);
    expect(typeof report.body.cutoff).toBe('string');
  });
});
