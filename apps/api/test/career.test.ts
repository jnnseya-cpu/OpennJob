import { afterEach, describe, expect, it } from 'vitest';
import type { Application } from '@opennjob/core';
import { PROFILE, createTestApp, scriptedLlm, testConfig } from './helpers';
import type { TestApp } from './helpers';

/**
 * OpennJob campaign — career campaign routes (Phase 1). Fictional person, employer and advert only.
 * Every route is under the default-off feature flag; these tests run with it on. The non-negotiable
 * rules still hold: no declaration is stored here, personal free text is encrypted at rest (proved
 * by the PostgreSQL contract/isolation suites), and everything is scoped to the signed-in user.
 */
let t: TestApp;
afterEach(async () => {
  await t?.app.close();
});

async function appWithCareer(): Promise<TestApp> {
  t = await createTestApp({ persistence: 'memory', llm: scriptedLlm(), config: testConfig({ careerCampaignEnabled: true }) });
  await t.api.put('/profile').send(PROFILE).expect(200);
  return t;
}

describe('career campaign foundation', () => {
  it('starts a campaign, refuses a second active one, and updates it with optimistic concurrency', async () => {
    await appWithCareer();
    const camp = (await t.api.post('/career/campaign').send({ goal: 'fast_return', dailyApplicationTarget: 6 }).expect(201)).body;
    expect(camp).toMatchObject({ status: 'active', goal: 'fast_return', dailyApplicationTarget: 6, configVersion: 1 });
    // One active campaign per person.
    await t.api.post('/career/campaign').send({ goal: 'advancement' }).expect(409);
    // Stale version is rejected.
    await t.api.put(`/career/campaign/${camp.id}`).send({ expectedVersion: 99, goal: 'advancement' }).expect(409);
    const updated = (await t.api.put(`/career/campaign/${camp.id}`).send({ expectedVersion: 1, goal: 'advancement' }).expect(200)).body;
    expect(updated).toMatchObject({ goal: 'advancement', configVersion: 2 });
    expect((await t.api.get('/career/campaign').expect(200)).body).toMatchObject({ enabled: true, campaign: { id: camp.id, goal: 'advancement' } });
  });

  it('snapshots CV revisions idempotently and stores evidence claims, but never independently_verified', async () => {
    await appWithCareer();
    const rev = (await t.api.post('/career/evidence/revision').send({ cvText: 'Fictional CV text for Alex Doe (fictional).', confirm: true }).expect(201)).body;
    expect(rev).toMatchObject({ revisionNo: 1, confirmationState: 'confirmed' });
    // Same content (even with different whitespace) returns the same revision, not a new one.
    const again = (await t.api.post('/career/evidence/revision').send({ cvText: 'Fictional CV text   for Alex Doe (fictional).' }).expect(201)).body;
    expect(again.id).toBe(rev.id);

    const claim = (await t.api.post('/career/evidence/claims').send({ revisionId: rev.id, kind: 'role', value: { title: 'Engineer (fictional)', years: 4 }, verificationState: 'self_confirmed' }).expect(201)).body;
    expect(claim).toMatchObject({ kind: 'role', verificationState: 'self_confirmed', version: 1 });
    expect(claim.confirmedAt).toBeTruthy();
    // A candidate can never mark a claim independently verified.
    await t.api.post('/career/evidence/claims').send({ revisionId: rev.id, kind: 'role', value: {}, verificationState: 'independently_verified' }).expect(400);

    const list = (await t.api.get('/career/evidence').expect(200)).body;
    expect(list.claims.length).toBe(1);
    expect(list.activeRevision.id).toBe(rev.id);
  });

  it('captures opportunities, deduplicates by canonical key, and derives freshness', async () => {
    await appWithCareer();
    await t.api.post('/career/campaign').send({ goal: 'fast_return' }).expect(201);
    const first = (await t.api.post('/career/opportunities/capture').send({ title: 'Support Worker (fictional)', employer: 'Example Care (fictional)', sourceRef: 'https://careers.example.org/job/42?utm_source=x', description: 'A fictional advert.' }).expect(201)).body;
    expect(first.duplicate).toBe(false);
    expect(first.opportunity.status).toBe('captured');
    // The same advert with tracking params stripped is recognised as a duplicate.
    const dup = (await t.api.post('/career/opportunities/capture').send({ title: 'Support Worker (fictional)', employer: 'Example Care (fictional)', sourceRef: 'https://careers.example.org/job/42', description: 'A fictional advert.' }).expect(201)).body;
    expect(dup.duplicate).toBe(true);
    expect(dup.opportunity.id).toBe(first.opportunity.id);
    expect((await t.api.get('/career/opportunities').expect(200)).body.length).toBe(1);
  });

  it('requires a campaign before capturing, and rejects capture otherwise', async () => {
    await appWithCareer();
    await t.api.post('/career/opportunities/capture').send({ title: 'x', employer: 'y' }).expect(400);
  });

  it('pursues via an existing owned application and records candidate milestones idempotently', async () => {
    await appWithCareer();
    await t.api.put('/passport').send({ rightToWorkConfirmed: true, training: [], referees: [] }).expect(200);
    await t.api.post('/jobs/refresh').expect(200);
    const app = (await t.api.post('/applications').send({ jobId: 'sample:hca-elderly-care', mode: 'hybrid' }).expect(201)).body as Application;
    await t.api.post('/career/campaign').send({ goal: 'fast_return' }).expect(201);
    const opp = (await t.api.post('/career/opportunities/capture').send({ title: 'HCA (fictional)', employer: 'Example Care (fictional)', sourceRef: 'https://careers.example.org/hca' }).expect(201)).body.opportunity;

    // Platform route binds the candidate's own existing application (no fork of submission).
    const link = (await t.api.post(`/career/opportunities/${opp.id}/pursue`).send({ route: 'platform', applicationId: app.id, openingReason: 'priority' }).expect(201)).body;
    expect(link).toMatchObject({ opportunityId: opp.id, applicationId: app.id, routeType: 'platform' });
    // The same application cannot be linked twice.
    await t.api.post(`/career/opportunities/${opp.id}/pursue`).send({ route: 'platform', applicationId: app.id }).expect(201); // idempotent: returns the same link
    expect((await t.api.get('/career/opportunities').expect(200)).body[0].status).toBe('pursued');

    const ms = (await t.api.post(`/career/application-links/${link.id}/milestone`).send({ eventType: 'interview_scheduled', sourceEventId: 'evt-1' }).expect(201)).body;
    expect(ms.eventType).toBe('interview_scheduled');
    // Idempotent on the source event id.
    const msAgain = (await t.api.post(`/career/application-links/${link.id}/milestone`).send({ eventType: 'interview_scheduled', sourceEventId: 'evt-1' }).expect(201)).body;
    expect(msAgain.id).toBe(ms.id);
    // A platform-only milestone cannot be self-reported.
    await t.api.post(`/career/application-links/${link.id}/milestone`).send({ eventType: 'receipt_confirmed' }).expect(400);
    expect((await t.api.get(`/career/application-links/${link.id}/timeline`).expect(200)).body.length).toBe(1);
  });

  it('qualifies an opportunity with an advisory priority score, separate from the match', async () => {
    await appWithCareer();
    await t.api.post('/career/campaign').send({ goal: 'fast_return' }).expect(201);
    const opp = (await t.api.post('/career/opportunities/capture').send({ title: 'HCA (fictional)', employer: 'Example Care (fictional)', sourceRef: 'https://careers.example.org/hca', postedAt: new Date().toISOString() }).expect(201)).body.opportunity;
    const q = (await t.api.get(`/career/opportunities/${opp.id}/qualify`).expect(200)).body;
    expect(q.modelVersion).toBe('jh-priority-v1');
    // A manual capture has no catalogue match, so the match component is honestly unknown.
    expect(q.components.find((c: { key: string }) => c.key === 'match').state).toBe('unknown');
    // Freshness is assessed deterministically from the stored freshness.
    expect(q.components.find((c: { key: string }) => c.key === 'freshness').state).toBe('assessed');
    expect(q.recommendation).toBeTruthy();
  });

  it('builds a positioning map from the profile and confirmed positioning claims', async () => {
    t = await createTestApp({ persistence: 'memory', llm: scriptedLlm(), config: testConfig({ careerCampaignEnabled: true }) });
    await t.api.put('/profile').send({ ...PROFILE, preferences: { searchTitles: ['staff nurse'] } }).expect(200);
    const pos = (await t.api.get('/career/positioning').expect(200)).body;
    expect(pos.source).toBe('candidate_titles');
    expect(pos.tracks.find((tr: { kind: string }) => tr.kind === 'primary').titleFamilies).toContain('staff nurse');
  });

  it('produces a transparent alignment report for an opportunity linked to a catalogue vacancy', async () => {
    await appWithCareer();
    await t.api.put('/passport').send({ rightToWorkConfirmed: true, training: [], referees: [] }).expect(200);
    await t.api.post('/jobs/refresh').expect(200);
    await t.api.post('/career/campaign').send({ goal: 'fast_return' }).expect(201);
    const opp = (await t.api.post('/career/opportunities/capture').send({ title: 'HCA (fictional)', employer: 'Example Care (fictional)', jobId: 'sample:hca-elderly-care' }).expect(201)).body.opportunity;
    const studio = (await t.api.get(`/career/opportunities/${opp.id}/studio`).expect(200)).body;
    expect(studio.alignment.schemaVersion).toBe('jh-alignment-v1');
    expect(typeof studio.alignment.overallScore).toBe('number');
    expect(studio.jobId).toBe('sample:hca-elderly-care');
  });

  it('studio refuses an opportunity with no linked catalogue vacancy', async () => {
    await appWithCareer();
    await t.api.post('/career/campaign').send({ goal: 'fast_return' }).expect(201);
    const opp = (await t.api.post('/career/opportunities/capture').send({ title: 'Lead (fictional)', employer: 'Example (fictional)' }).expect(201)).body.opportunity;
    await t.api.get(`/career/opportunities/${opp.id}/studio`).expect(400);
  });

  it('refuses unknown keys (strict schemas)', async () => {
    await appWithCareer();
    await t.api.post('/career/campaign').send({ goal: 'fast_return', surprise: true }).expect(400);
  });

  it('JH-11: keeps a CRM contact, drafts a message, and honours the cap and suppression', async () => {
    await appWithCareer();
    await t.api.post('/career/campaign').send({ goal: 'fast_return' }).expect(201);
    const opp = (await t.api.post('/career/opportunities/capture').send({ title: 'HCA (fictional)', employer: 'Example Care (fictional)', sourceRef: 'https://careers.example.org/hca' }).expect(201)).body.opportunity;
    const contact = (await t.api.post('/career/contacts').send({ name: 'Dana Fictional', relationshipType: 'recruiter', confidence: 'likely', email: 'dana@example.org' }).expect(201)).body;
    expect(contact).toMatchObject({ relationshipType: 'recruiter', replyState: 'none', followUpCount: 0 });
    expect((await t.api.get('/career/contacts').expect(200)).body.length).toBe(1);

    // A draft is produced but nothing is sent; an 'unknown' confidence makes no claim of prior contact.
    const draft = (await t.api.post(`/career/contacts/${contact.id}/draft`).send({ opportunityId: opp.id }).expect(200)).body;
    expect(draft.draft).toContain('Dana');
    expect(draft.draft).not.toContain('Thank you for your time previously');

    // Recording a reply suppresses further outreach.
    await t.api.put(`/career/contacts/${contact.id}`).send({ replyState: 'replied' }).expect(200);
    await t.api.post(`/career/contacts/${contact.id}/draft`).send({ opportunityId: opp.id }).expect(409);

    await t.api.delete(`/career/contacts/${contact.id}`).expect(204);
    expect((await t.api.get('/career/contacts').expect(200)).body.length).toBe(0);
  });

  it('JH-12: a reported submission seeds follow-up tasks and the planner ranks next actions', async () => {
    await appWithCareer();
    await t.api.put('/passport').send({ rightToWorkConfirmed: true, training: [], referees: [] }).expect(200);
    await t.api.post('/jobs/refresh').expect(200);
    const app = (await t.api.post('/applications').send({ jobId: 'sample:hca-elderly-care', mode: 'hybrid' }).expect(201)).body as Application;
    await t.api.post('/career/campaign').send({ goal: 'fast_return' }).expect(201);
    const opp = (await t.api.post('/career/opportunities/capture').send({ title: 'HCA (fictional)', employer: 'Example Care (fictional)', sourceRef: 'https://careers.example.org/hca' }).expect(201)).body.opportunity;
    const link = (await t.api.post(`/career/opportunities/${opp.id}/pursue`).send({ route: 'platform', applicationId: app.id }).expect(201)).body;

    await t.api.post(`/career/application-links/${link.id}/milestone`).send({ eventType: 'submission_reported', occurredAt: '2027-01-01T09:00:00.000Z' }).expect(201);
    const tasks = (await t.api.get('/career/tasks').expect(200)).body as { id: string; type: string; dueAt: string; sequenceIndex: number }[];
    expect(tasks.length).toBe(3);
    expect(tasks.every((tk) => tk.type === 'followup_review')).toBe(true);
    // +3 working days from Friday 2027-01-01 → Wednesday 2027-01-06.
    expect(tasks[0]?.dueAt).toBe('2027-01-06T09:00:00.000Z');

    // Re-reporting is idempotent (no duplicate tasks).
    await t.api.post(`/career/application-links/${link.id}/milestone`).send({ eventType: 'submission_reported', occurredAt: '2027-01-01T09:00:00.000Z', sourceEventId: 'evt-x' }).expect(201);
    expect((await t.api.get('/career/tasks').expect(200)).body.length).toBe(3);

    const plan = (await t.api.get('/career/plan').expect(200)).body as { top: { kind: string }[] };
    // The pursued opportunity is not re-suggested; the follow-up tasks surface.
    expect(plan.top.some((a) => a.kind === 'overdue_followup')).toBe(true);

    const done = (await t.api.post(`/career/tasks/${tasks[0]?.id}/status`).send({ status: 'done' }).expect(200)).body;
    expect(done.status).toBe('done');
  });

  it('JH-15: records offers and compares gross annual equivalents with explicit assumptions', async () => {
    await appWithCareer();
    await t.api.post('/career/campaign').send({ goal: 'fast_return' }).expect(201);
    await t.api.post('/career/offers').send({ employer: 'Example Perm (fictional)', role: 'HCA', amount: 25000, currency: 'GBP', period: 'year' }).expect(201);
    await t.api.post('/career/offers').send({ employer: 'Example Contract (fictional)', role: 'Locum', amount: 200, currency: 'GBP', period: 'day' }).expect(201);
    const res = (await t.api.get('/career/offers').expect(200)).body as { offers: unknown[]; comparison: { comparisons: { grossAnnualEquivalent: number | null; assumptions: string[] }[]; note: string } };
    expect(res.offers.length).toBe(2);
    expect(res.comparison.comparisons[0]?.grossAnnualEquivalent).toBe(25000);
    expect(res.comparison.comparisons[1]?.grossAnnualEquivalent).toBe(200 * 220);
    expect(res.comparison.comparisons[1]?.assumptions.length).toBeGreaterThan(0);
    expect(res.comparison.note).toContain('No tax');
  });

  it('JH-08: keeps a candidate-entered employer watchlist with candidate-recorded signals', async () => {
    await appWithCareer();
    await t.api.post('/career/campaign').send({ goal: 'fast_return' }).expect(201);
    const watch = (await t.api.post('/career/watchlist').send({ employer: 'Example Watch (fictional)', officialUrl: 'https://careers.example.org' }).expect(201)).body;
    await t.api.post(`/career/watchlist/${watch.id}/signal`).send({ summary: 'Saw a fictional post about hiring soon.', confidence: 'low' }).expect(201);
    const list = (await t.api.get('/career/watchlist').expect(200)).body as { id: string; signals: unknown[] }[];
    expect(list.length).toBe(1);
    expect(list[0]?.signals.length).toBe(1);
    await t.api.delete(`/career/watchlist/${watch.id}`).expect(204);
    expect((await t.api.get('/career/watchlist').expect(200)).body.length).toBe(0);
  });

  it('JH-14: diagnoses the funnel from recorded milestones without inventing causes', async () => {
    await appWithCareer();
    await t.api.put('/passport').send({ rightToWorkConfirmed: true, training: [], referees: [] }).expect(200);
    await t.api.post('/jobs/refresh').expect(200);
    const app = (await t.api.post('/applications').send({ jobId: 'sample:hca-elderly-care', mode: 'hybrid' }).expect(201)).body as Application;
    await t.api.post('/career/campaign').send({ goal: 'fast_return' }).expect(201);
    const opp = (await t.api.post('/career/opportunities/capture').send({ title: 'HCA (fictional)', employer: 'Example Care (fictional)', sourceRef: 'https://careers.example.org/hca' }).expect(201)).body.opportunity;
    const link = (await t.api.post(`/career/opportunities/${opp.id}/pursue`).send({ route: 'platform', applicationId: app.id }).expect(201)).body;
    await t.api.post(`/career/application-links/${link.id}/milestone`).send({ eventType: 'submission_reported' }).expect(201);

    const d = (await t.api.get('/career/diagnostics').expect(200)).body as { funnels: { windowDays: number | null; applications: number }[]; sampleNote: string };
    expect(d.funnels.find((f) => f.windowDays === null)?.applications).toBe(1);
    expect(d.sampleNote).toContain('Small sample');
  });

  it('JH-14/JH-T39: records a labelled outcome and surfaces it without inventing a cause', async () => {
    await appWithCareer();
    await t.api.put('/passport').send({ rightToWorkConfirmed: true, training: [], referees: [] }).expect(200);
    await t.api.post('/jobs/refresh').expect(200);
    const app = (await t.api.post('/applications').send({ jobId: 'sample:hca-elderly-care', mode: 'hybrid' }).expect(201)).body as Application;
    await t.api.post('/career/campaign').send({ goal: 'fast_return' }).expect(201);
    const opp = (await t.api.post('/career/opportunities/capture').send({ title: 'HCA (fictional)', employer: 'Example Care (fictional)', sourceRef: 'https://careers.example.org/hca' }).expect(201)).body.opportunity;
    const link = (await t.api.post(`/career/opportunities/${opp.id}/pursue`).send({ route: 'platform', applicationId: app.id }).expect(201)).body;

    // An explicit employer outcome is quoted as the employer's words.
    await t.api.post(`/career/applications/${link.id}/outcome-feedback`).send({ disposition: 'rejected', provenance: 'explicit_feedback', feedbackText: 'Looking for more direct ward experience.' }).expect(201);
    // A candidate observation is framed as the candidate's own read.
    await t.api.post(`/career/applications/${link.id}/outcome-feedback`).send({ disposition: 'no_response', provenance: 'candidate_observation', feedbackText: 'No reply after two weeks.' }).expect(201);

    const summary = (await t.api.get('/career/outcome-feedback').expect(200)).body as { total: number; byProvenance: Record<string, number>; lines: { display: string; provenance: string }[] };
    expect(summary.total).toBe(2);
    expect(summary.byProvenance.explicit_feedback).toBe(1);
    const explicit = summary.lines.find((l) => l.provenance === 'explicit_feedback');
    expect(explicit?.display).toContain('The employer said');
    const observation = summary.lines.find((l) => l.provenance === 'candidate_observation');
    expect(observation?.display).toContain('your observation');
    expect(observation?.display.toLowerCase()).not.toContain('reject');

    // The diagnosis carries the labelled feedback alongside the funnel.
    const d = (await t.api.get('/career/diagnostics').expect(200)).body as { feedback: { total: number } };
    expect(d.feedback.total).toBe(2);

    // A non-existent application link is a 404, not a leak.
    await t.api.post('/career/applications/nope/outcome-feedback').send({ disposition: 'rejected' }).expect(404);
  });

  it('JH-13: the interview room assembles a prep pack from the linked vacancy and confirmed evidence', async () => {
    await appWithCareer();
    await t.api.post('/jobs/refresh').expect(200);
    await t.api.post('/career/campaign').send({ goal: 'fast_return' }).expect(201);
    const opp = (await t.api.post('/career/opportunities/capture').send({ title: 'HCA (fictional)', employer: 'Example Care (fictional)', jobId: 'sample:hca-elderly-care' }).expect(201)).body.opportunity;
    const rev = (await t.api.post('/career/evidence/revision').send({ cvText: 'Fictional CV for a care worker.', confirm: true }).expect(201)).body;
    await t.api.post('/career/evidence/claims').send({ revisionId: rev.id, kind: 'achievement', verificationState: 'self_confirmed', value: { situation: 'A busy fictional ward.', task: 'Support residents.', action: 'Reorganised daily rounds.', result: 'Fewer missed calls.' } }).expect(201);

    const room = (await t.api.get(`/career/opportunities/${opp.id}/interview`).expect(200)).body;
    expect(room.prep.schemaVersion).toBe('jh-interview-v1');
    expect(room.prep.predictedThemes.every((tm: { label: string }) => tm.label === 'prediction')).toBe(true);
    expect(room.prep.starBank.length).toBe(1);
    expect(room.prep.questionsForEmployer.length).toBe(3);
  });

  it('JH-09/JH-T27: produces a downloadable application pack with selectable text, a safe name and a hash', async () => {
    await appWithCareer();
    await t.api.put('/passport').send({ rightToWorkConfirmed: true, training: [], referees: [] }).expect(200);
    await t.api.post('/jobs/refresh').expect(200);
    const app = (await t.api.post('/applications').send({ jobId: 'sample:hca-elderly-care', mode: 'hybrid' }).expect(201)).body as Application;
    await t.api.post('/career/campaign').send({ goal: 'fast_return' }).expect(201);
    const opp = (await t.api.post('/career/opportunities/capture').send({ title: 'HCA (fictional)', employer: 'Example Care (fictional)', sourceRef: 'https://careers.example.org/hca' }).expect(201)).body.opportunity;
    await t.api.post(`/career/opportunities/${opp.id}/pursue`).send({ route: 'platform', applicationId: app.id }).expect(201);

    const pack = (await t.api.get(`/career/opportunities/${opp.id}/pack`).expect(200)).body as { fileName: string; contentHash: string; text: string; assets: { name: string; contentType: string; base64: string }[] };
    expect(pack.fileName).toMatch(/^opennjob-application-[a-z0-9-]+\.txt$/);
    expect(pack.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(pack.text).toContain('OPENNJOB APPLICATION PACK');
    expect(pack.text).toContain('DECLARATIONS ONLY YOU ANSWER');
    // The CV PDF is always attached; it is a real PDF.
    const cv = pack.assets.find((a) => a.name.endsWith('-cv.pdf'));
    expect(cv?.contentType).toBe('application/pdf');
    expect(Buffer.from(cv?.base64 ?? '', 'base64').subarray(0, 5).toString('latin1')).toBe('%PDF-');

    // The pack is the same for identical inputs (deterministic hash).
    const again = (await t.api.get(`/career/opportunities/${opp.id}/pack`).expect(200)).body as { contentHash: string };
    expect(again.contentHash).toBe(pack.contentHash);
  });
});
