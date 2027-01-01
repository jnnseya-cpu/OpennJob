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

/** Approve an objective item (correct = opt_b) on comp1 and return its id. */
async function objectiveItem(reqId: string, criterionId = 'comp1'): Promise<string> {
  const item = await srv().post(`/api/v1/requisitions/${reqId}/items`).set(auth(ops)).send({
    criterionId,
    type: 'OBJECTIVE_SINGLE',
    prompt: 'Which documented action is required before proceeding (fictional procedure)?',
    options: [{ id: 'opt_a', label: 'Proceed and note later' }, { id: 'opt_b', label: 'Record the exception and notify the lead' }],
    correctOptionIds: ['opt_b'],
    anchors: [],
  });
  expect(item.status).toBe(201);
  await srv().post(`/api/v1/items/${item.body.id}/approve`).set(auth(ops));
  return item.body.id as string;
}

async function openItem(reqId: string, criterionId = 'beh1'): Promise<string> {
  const item = await srv().post(`/api/v1/requisitions/${reqId}/items`).set(auth(ops)).send({
    criterionId,
    type: 'BEHAVIOURAL_STAR',
    prompt: 'Describe how you would clarify a changed authorised instruction (STAR).',
    options: [],
    anchors: ['0 contradictory after review', '4 clear confirmation, reporting and following procedure'],
  });
  await srv().post(`/api/v1/items/${item.body.id}/approve`).set(auth(ops));
  return item.body.id as string;
}

async function approvedForm(reqId: string, itemIds: string[]): Promise<string> {
  const form = await srv().post(`/api/v1/requisitions/${reqId}/test-forms`).set(auth(ops)).send({ itemIds, attemptLimit: 1, allowResume: true });
  expect(form.status).toBe(201);
  const approved = await srv().post(`/api/v1/test-forms/${form.body.id}/approve`).set(auth(ops));
  expect(approved.status).toBe(201);
  return form.body.id as string;
}

/** Publish a job, candidate applies and submits; return the application id. */
async function submittedApplication(reqId: string, token: string): Promise<string> {
  const job = await srv().post(`/api/v1/requisitions/${reqId}/publish`).set(auth(ops)).send({ summary: 'Operative', location: 'Leeds', workMode: 'ONSITE', contractType: 'Temporary' });
  const apply = await srv().post(`/public/v1/jobs/${job.body.id}/applications`).set(auth(token)).send({ acceptTerms: true, intakeMode: 'full' });
  await srv().post(`/public/v1/applications/${apply.body.id}/submit`).set(auth(token));
  return apply.body.id as string;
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

describe('JNN-R Test Studio, delivery and marking (R04)', () => {
  it('R-T31: an unapproved item cannot go in a form; an approved form is frozen and immutable', async () => {
    const reqId = await approvedRequisition();
    const draft = await srv().post(`/api/v1/requisitions/${reqId}/items`).set(auth(ops)).send({
      criterionId: 'comp1', type: 'OBJECTIVE_SINGLE', prompt: 'q', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], correctOptionIds: ['a'], anchors: [],
    });
    const badForm = await srv().post(`/api/v1/requisitions/${reqId}/test-forms`).set(auth(ops)).send({ itemIds: [draft.body.id], attemptLimit: 1, allowResume: true });
    expect(badForm.status).toBe(422); // item not approved

    const itemId = await objectiveItem(reqId);
    const formId = await approvedForm(reqId, [itemId]);
    const reApprove = await srv().post(`/api/v1/test-forms/${formId}/approve`).set(auth(ops));
    expect(reApprove.status).toBe(423); // already frozen
  });

  it('refuses an item whose criterion is not in the rubric', async () => {
    const reqId = await approvedRequisition();
    const res = await srv().post(`/api/v1/requisitions/${reqId}/items`).set(auth(ops)).send({
      criterionId: 'not_a_criterion', type: 'SHORT_TEXT', prompt: 'q', options: [], anchors: ['0', '4'],
    });
    expect(res.status).toBe(422);
  });

  it('R-T33: the candidate attempt view carries no answer key, and another candidate cannot open it', async () => {
    const reqId = await approvedRequisition();
    const itemId = await objectiveItem(reqId);
    const formId = await approvedForm(reqId, [itemId]);
    const adaToken = await signInToken(ctx, ADA.email, ADA.secret);
    const appId = await submittedApplication(reqId, adaToken);
    const assign = await srv().post(`/api/v1/applications/${appId}/test-assignments`).set(auth(ops)).send({ formVersionId: formId });
    expect(assign.status).toBe(201);

    const attempt = await srv().post(`/api/v1/my/test-assignments/${assign.body.id}/start`).set(auth(adaToken));
    expect(attempt.status).toBe(201);
    const view = await srv().get(`/api/v1/my/test-attempts/${attempt.body.id}`).set(auth(adaToken));
    expect(view.status).toBe(200);
    const serialised = JSON.stringify(view.body);
    // The options are shown (the candidate must choose); but which one is correct is server-only.
    expect(serialised).toContain('opt_b');
    expect(serialised).not.toContain('answerKey');
    expect(serialised).not.toContain('correctOptionIds');
    expect(serialised).not.toContain('anchors');

    // Ben has applied too but must not see Ada's attempt.
    const benToken = await signInToken(ctx, BEN.email, BEN.secret);
    await submittedApplication(reqId, benToken);
    const steal = await srv().get(`/api/v1/my/test-attempts/${attempt.body.id}`).set(auth(benToken));
    expect(steal.status).toBe(403);
  });

  it('R-T32: an attempt resumes without a new seed and submits once, immutably', async () => {
    const reqId = await approvedRequisition();
    const itemId = await objectiveItem(reqId);
    const formId = await approvedForm(reqId, [itemId]);
    const adaToken = await signInToken(ctx, ADA.email, ADA.secret);
    const appId = await submittedApplication(reqId, adaToken);
    const assign = await srv().post(`/api/v1/applications/${appId}/test-assignments`).set(auth(ops)).send({ formVersionId: formId });

    const first = await srv().post(`/api/v1/my/test-assignments/${assign.body.id}/start`).set(auth(adaToken));
    const attemptId = first.body.id as string;
    await srv().post(`/api/v1/my/test-attempts/${attemptId}/responses`).set(auth(adaToken)).send({ itemId, value: 'opt_b' });
    await srv().post(`/api/v1/my/test-attempts/${attemptId}/pause`).set(auth(adaToken));

    const resume = await srv().post(`/api/v1/my/test-assignments/${assign.body.id}/start`).set(auth(adaToken));
    expect(resume.body.id).toBe(attemptId); // same attempt, same seed
    expect(resume.body.seed).toBe(first.body.seed);

    const submit = await srv().post(`/api/v1/my/test-attempts/${attemptId}/submit`).set(auth(adaToken));
    expect(submit.body.status).toBe('submitted');
    const hash = submit.body.submittedHash as string;
    const submitAgain = await srv().post(`/api/v1/my/test-attempts/${attemptId}/submit`).set(auth(adaToken));
    expect(submitAgain.body.submittedHash).toBe(hash); // idempotent, not a second response

    const late = await srv().post(`/api/v1/my/test-attempts/${attemptId}/responses`).set(auth(adaToken)).send({ itemId, value: 'opt_a' });
    expect(late.status).toBe(422); // cannot change a submitted attempt
  });

  it('R-T36: objective marking is deterministic; unknown is not zero; a human confirms open responses', async () => {
    const reqId = await approvedRequisition();
    const objId = await objectiveItem(reqId); // comp1
    const openId = await openItem(reqId); // beh1
    const formId = await approvedForm(reqId, [objId, openId]);
    const adaToken = await signInToken(ctx, ADA.email, ADA.secret);
    const appId = await submittedApplication(reqId, adaToken);
    const assign = await srv().post(`/api/v1/applications/${appId}/test-assignments`).set(auth(ops)).send({ formVersionId: formId });
    const attempt = await srv().post(`/api/v1/my/test-assignments/${assign.body.id}/start`).set(auth(adaToken));
    const attemptId = attempt.body.id as string;
    // Answer the objective item correctly, leave the open item with text; don't answer a second run.
    await srv().post(`/api/v1/my/test-attempts/${attemptId}/responses`).set(auth(adaToken)).send({ itemId: objId, value: 'opt_b' });
    await srv().post(`/api/v1/my/test-attempts/${attemptId}/responses`).set(auth(adaToken)).send({ itemId: openId, value: 'I confirmed the authorised instruction and reported the change.' });
    await srv().post(`/api/v1/my/test-attempts/${attemptId}/submit`).set(auth(adaToken));

    const marked = await srv().post(`/api/v1/test-attempts/${attemptId}/mark`).set(auth(ops));
    expect(marked.status).toBe(201);
    const comp = (marked.body as { criterionId: string; status: string; band: number | null }[]).find((m) => m.criterionId === 'comp1');
    const beh = (marked.body as { criterionId: string; status: string; method: string }[]).find((m) => m.criterionId === 'beh1');
    expect(comp).toMatchObject({ status: 'ASSESSED', band: 4 }); // correct objective → band 4
    expect(beh).toMatchObject({ status: 'PENDING_MARK', method: 'agent_proposed' }); // open → human needed

    // A human moderator confirms the behavioural band with a reason and a source.
    const moderate = await srv().post(`/api/v1/applications/${appId}/marks`).set(auth(ops)).send({
      criterionId: 'beh1', status: 'ASSESSED', band: 3, reason: 'Clear confirmation and reporting; cited response.',
      sourceRefs: [{ revision_id: attemptId, locator: `item:${openId}` }],
    });
    expect(moderate.status).toBe(201);
    expect(moderate.body).toMatchObject({ status: 'ASSESSED', band: 3, method: 'human' });

    const current = await srv().get(`/api/v1/applications/${appId}/marks`).set(auth(ops));
    const behNow = (current.body as { criterionId: string; band: number }[]).find((m) => m.criterionId === 'beh1');
    expect(behNow?.band).toBe(3); // the human mark supersedes the pending one
  });

  it('R-T36: an assessed mark needs a band and evidence; unknown carries neither', async () => {
    const reqId = await approvedRequisition();
    const adaToken = await signInToken(ctx, ADA.email, ADA.secret);
    const appId = await submittedApplication(reqId, adaToken);
    const noBand = await srv().post(`/api/v1/applications/${appId}/marks`).set(auth(ops)).send({ criterionId: 'cv1', status: 'ASSESSED', reason: 'x', sourceRefs: [{ revision_id: 'r', locator: 'l' }] });
    expect(noBand.status).toBe(422);
    const noEvidence = await srv().post(`/api/v1/applications/${appId}/marks`).set(auth(ops)).send({ criterionId: 'cv1', status: 'ASSESSED', band: 3, reason: 'x' });
    expect(noEvidence.status).toBe(422);
    const unknown = await srv().post(`/api/v1/applications/${appId}/marks`).set(auth(ops)).send({ criterionId: 'cv1', status: 'UNKNOWN', reason: 'no CV supplied yet' });
    expect(unknown.status).toBe(201);
    expect(unknown.body.band).toBeNull();
  });
});
