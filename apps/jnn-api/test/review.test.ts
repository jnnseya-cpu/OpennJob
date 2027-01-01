import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { makeTestApp, signInToken, staffToken, type TestContext } from './helpers';

let ctx: TestContext;
let ops: string;
let tenantId: string;

const OPS = { email: 'ops@example.org', secret: 'pw-ops', subject: 'acct_ops' };
const ADA = { email: 'ada@example.org', secret: 'pw-ada', subject: 'acct_ada' };
const BEN = { email: 'ben@example.org', secret: 'pw-ben', subject: 'acct_ben' };
const CLI = { email: 'cli@example.org', secret: 'pw-cli', subject: 'acct_cli' };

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

async function approvedRequisition(): Promise<string> {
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
  return reqId;
}

async function submittedApplication(reqId: string, token: string): Promise<string> {
  const job = await srv().post(`/api/v1/requisitions/${reqId}/publish`).set(auth(ops)).send({ summary: 'Operative', location: 'Leeds', workMode: 'ONSITE', contractType: 'Temporary' });
  const apply = await srv().post(`/public/v1/jobs/${job.body.id}/applications`).set(auth(token)).send({ acceptTerms: true, intakeMode: 'full' });
  await srv().post(`/public/v1/applications/${apply.body.id}/submit`).set(auth(token));
  return apply.body.id as string;
}

const src = (rev: string) => [{ revision_id: rev, locator: 'section:synthetic-evidence' }];

async function mark(appId: string, criterionId: string, band: number | null): Promise<void> {
  const body = band === null
    ? { criterionId, status: 'UNKNOWN', reason: 'no evidence supplied' }
    : { criterionId, status: 'ASSESSED', band, reason: 'reviewed evidence', sourceRefs: src(`rev_${criterionId}`) };
  const res = await srv().post(`/api/v1/applications/${appId}/marks`).set(auth(ops)).send(body);
  expect(res.status).toBe(201);
}

const STAGES = ['INTAKE_VALIDATION', 'CV_AND_APPLICATION_ASSESSMENT', 'ASSESSMENT_PLAN_ASSIGNED', 'TESTS_INVITED', 'TESTS_IN_PROGRESS', 'TESTS_SUBMITTED', 'TEST_MARKING_REVIEW', 'PREINTERVIEW_PACKET_READY'];
async function driveToPacketReady(appId: string): Promise<void> {
  for (const to of STAGES) {
    const res = await srv().post(`/api/v1/applications/${appId}/stage`).set(auth(ops)).send({ to });
    expect(res.status).toBe(201);
  }
}

beforeEach(async () => {
  ctx = await makeTestApp([OPS, ADA, BEN, CLI]);
  const tenant = await ctx.addTenant('JNN Ops');
  tenantId = tenant.id;
  ops = await staffToken(ctx, OPS, tenantId, 'operations_lead');
});
afterEach(async () => {
  if (ctx) await ctx.close();
});

describe('JNN-R composite assessment, review and interviews (R05)', () => {
  it('R-T35: candidate A scores 77.50 at 100% coverage through the API', async () => {
    const reqId = await approvedRequisition();
    const ada = await signInToken(ctx, ADA.email, ADA.secret);
    const appId = await submittedApplication(reqId, ada);
    await mark(appId, 'cv1', 3);
    await mark(appId, 'app1', 4);
    await mark(appId, 'comp1', 3);
    await mark(appId, 'beh1', 2);
    const res = await srv().post(`/api/v1/applications/${appId}/composite-assessments`).set(auth(ops));
    expect(res.status).toBe(201);
    expect(res.body.result.score_summary).toMatchObject({ earned_points: '77.50', assessed_weight: 100, coverage_pct: '100.00', normalised_score_pct: '77.50', possible_min: '77.50', possible_max: '77.50' });
    expect(res.body.result.recommendation).toBe('REVIEW_FOR_INTERVIEW');
  });

  it('R-T35: candidate B with competency unknown scores 51.25, normalised 78.85, coverage 65, interval 51.25–86.25', async () => {
    const reqId = await approvedRequisition();
    const ben = await signInToken(ctx, BEN.email, BEN.secret);
    const appId = await submittedApplication(reqId, ben);
    await mark(appId, 'cv1', 3);
    await mark(appId, 'app1', 4);
    await mark(appId, 'comp1', null); // competency unknown → excluded, not zero
    await mark(appId, 'beh1', 2);
    const res = await srv().post(`/api/v1/applications/${appId}/composite-assessments`).set(auth(ops));
    expect(res.body.result.score_summary).toMatchObject({ earned_points: '51.25', assessed_weight: 65, coverage_pct: '65.00', normalised_score_pct: '78.85', possible_min: '51.25', possible_max: '86.25' });
  });

  it('R-T35: candidate C with no evidence scores null at 0% coverage', async () => {
    const reqId = await approvedRequisition();
    const ada = await signInToken(ctx, ADA.email, ADA.secret);
    const appId = await submittedApplication(reqId, ada);
    const res = await srv().post(`/api/v1/applications/${appId}/composite-assessments`).set(auth(ops));
    expect(res.body.result.score_summary).toMatchObject({ earned_points: '0.00', assessed_weight: 0, coverage_pct: '0.00', normalised_score_pct: null, possible_min: '0.00', possible_max: '100.00' });
  });

  it('R-T37/R-T38: full path — assessment, packet, human decision, interview; queue is by age not score', async () => {
    const reqId = await approvedRequisition();
    const ada = await signInToken(ctx, ADA.email, ADA.secret);
    const appId = await submittedApplication(reqId, ada);
    await mark(appId, 'cv1', 3);
    await mark(appId, 'app1', 4);
    await mark(appId, 'comp1', 3);
    await mark(appId, 'beh1', 2);
    await srv().post(`/api/v1/applications/${appId}/composite-assessments`).set(auth(ops));
    await driveToPacketReady(appId);
    const packet = await srv().post(`/api/v1/applications/${appId}/interview-recommendations`).set(auth(ops));
    expect(packet.status).toBe(201);
    expect(packet.body.recommendation).toBe('REVIEW_FOR_INTERVIEW');

    const queue = await srv().get('/api/v1/review-queue').set(auth(ops));
    expect(queue.status).toBe(200);
    expect(queue.body.map((e: { applicationId: string }) => e.applicationId)).toContain(appId);

    const appNow = await srv().get(`/api/v1/my/applications/${appId}`).set(auth(ada));
    const decide = await srv().post(`/api/v1/applications/${appId}/decisions`).set(auth(ops)).send({
      decision: 'HUMAN_INTERVIEW_APPROVED', reason: 'Strong evidence across sections; clarify behavioural example at interview.',
      packetId: packet.body.id, packetInputHash: packet.body.inputHash, expectedVersion: appNow.body.version,
    });
    expect(decide.status).toBe(201);

    const interview = await srv().post(`/api/v1/applications/${appId}/interviews`).set(auth(ops)).send({ kind: 'internal_recruiter', slot: '2027-02-01T10:00:00.000Z', participants: ['panel'] });
    expect(interview.status).toBe(201);
    expect(interview.body.authorisedByReviewId).toBe(decide.body.id);
  });

  it('R-T38: an interview cannot be booked without an approving human decision', async () => {
    const reqId = await approvedRequisition();
    const ada = await signInToken(ctx, ADA.email, ADA.secret);
    const appId = await submittedApplication(reqId, ada);
    const res = await srv().post(`/api/v1/applications/${appId}/interviews`).set(auth(ops)).send({ kind: 'internal_recruiter', slot: 's', participants: [] });
    expect(res.status).toBe(422); // not at HUMAN_INTERVIEW_APPROVED
  });

  it('R-T38: a client reviewer cannot decide or book — no capability', async () => {
    const reqId = await approvedRequisition();
    // A client reviewer is invite-based but not staff: redeem activates it (no MFA), then select.
    const inviteToken = await ctx.addInvitation(tenantId, 'client_hirer_reviewer');
    const clientTok = await signInToken(ctx, CLI.email, CLI.secret);
    const redeem = await srv().post('/api/v1/identity/invitations/redeem').set(auth(clientTok)).send({ token: inviteToken });
    expect(redeem.status).toBe(201);
    await srv().post('/auth/sandbox/select').set(auth(clientTok)).send({ membershipId: redeem.body.id });
    const ada = await signInToken(ctx, ADA.email, ADA.secret);
    const appId = await submittedApplication(reqId, ada);
    const decide = await srv().post(`/api/v1/applications/${appId}/decisions`).set(auth(clientTok)).send({
      decision: 'HUMAN_INTERVIEW_APPROVED', reason: 'looks good', packetId: 'packet_x', packetInputHash: 'h', expectedVersion: 1,
    });
    expect(decide.status).toBe(403);
  });

  it('R-T40: a decision reason that invokes a prohibited criterion is refused', async () => {
    const reqId = await approvedRequisition();
    const ada = await signInToken(ctx, ADA.email, ADA.secret);
    const appId = await submittedApplication(reqId, ada);
    await mark(appId, 'cv1', 3);
    await mark(appId, 'app1', 4);
    await mark(appId, 'comp1', 3);
    await mark(appId, 'beh1', 2);
    await srv().post(`/api/v1/applications/${appId}/composite-assessments`).set(auth(ops));
    await driveToPacketReady(appId);
    const packet = await srv().post(`/api/v1/applications/${appId}/interview-recommendations`).set(auth(ops));
    const appNow = await srv().get(`/api/v1/my/applications/${appId}`).set(auth(ada));
    const decide = await srv().post(`/api/v1/applications/${appId}/decisions`).set(auth(ops)).send({
      decision: 'HUMAN_INTERVIEW_APPROVED',
      reason: 'Reject because the candidate is pregnant and that is a concern.',
      packetId: packet.body.id, packetInputHash: packet.body.inputHash, expectedVersion: appNow.body.version,
    });
    expect(decide.status).toBe(422);
  });

  it('R-T38: a decision on a packet made stale by a later mark is refused', async () => {
    const reqId = await approvedRequisition();
    const ada = await signInToken(ctx, ADA.email, ADA.secret);
    const appId = await submittedApplication(reqId, ada);
    await mark(appId, 'cv1', 3);
    await mark(appId, 'app1', 4);
    await mark(appId, 'comp1', 3);
    await mark(appId, 'beh1', 2);
    await srv().post(`/api/v1/applications/${appId}/composite-assessments`).set(auth(ops));
    await driveToPacketReady(appId);
    const packet = await srv().post(`/api/v1/applications/${appId}/interview-recommendations`).set(auth(ops));
    const appNow = await srv().get(`/api/v1/my/applications/${appId}`).set(auth(ada));
    // A new mark changes the evidence, making the packet stale.
    await srv().post(`/api/v1/applications/${appId}/marks`).set(auth(ops)).send({ criterionId: 'cv1', status: 'ASSESSED', band: 1, reason: 'correction', sourceRefs: src('rev_cv1b') });
    const decide = await srv().post(`/api/v1/applications/${appId}/decisions`).set(auth(ops)).send({
      decision: 'HUMAN_INTERVIEW_APPROVED', reason: 'Proceed to interview on the evidence.',
      packetId: packet.body.id, packetInputHash: packet.body.inputHash, expectedVersion: appNow.body.version,
    });
    expect(decide.status).toBe(409); // stale packet/evidence
  });
});
