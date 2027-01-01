import { afterEach, describe, expect, it } from 'vitest';
import type { Application, CreditEntry, Job, RateCard } from '@opennjob/core';
import { PASSPORT, PROFILE, USER_ID, createTestApp, testConfig } from './helpers';
import { scriptedLlm } from './helpers';
import type { TestApp } from './helpers';

/**
 * Pay-as-you-go charging (OpennJob opens to everyone on prepaid credits). These tests drive the
 * real draft path: a metered LLM call is charged against the credit ledger, and a person with no
 * credit is degraded to the no-AI draft (held 'no-credit'), never blocked from having the draft.
 * Fictional person, employer and advert only.
 */
let t: TestApp;
afterEach(async () => {
  await t?.app.close();
});

const EMPLOYER_KEY = 'employer-key-not-a-secret';
const RATE_CARD: RateCard = { inputPerMillionMinor: 300, outputPerMillionMinor: 1500, currency: 'GBP', markup: 4 };

async function postNurseJob(): Promise<Job> {
  const res = await t
    .raw()
    .post('/employer/jobs')
    .set('Authorization', `Bearer ${EMPLOYER_KEY}`)
    .send({
      title: 'Staff Nurse (fictional)',
      employer: 'Moorside Care (fictional)',
      description: 'A fictional ward vacancy: medication rounds and care plans.',
      country: 'gb',
      city: 'Leeds',
      applyUrl: 'https://example.org/apply/1',
      criteria: [{ label: 'Medication rounds', essential: true, keywords: ['medication'] }],
    })
    .expect(201);
  return res.body as Job;
}

async function setUpPerson() {
  await t.api.put('/profile').send(PROFILE).expect(200);
  await t.api.put('/passport').send(PASSPORT).expect(200);
}

describe('pay-as-you-go charging', () => {
  it('charges a metered LLM draft against the credit ledger when a rate card is set', async () => {
    t = await createTestApp({ sources: [], llm: scriptedLlm(), config: testConfig({ employerKey: EMPLOYER_KEY, rateCard: RATE_CARD }) });
    await setUpPerson();
    await t.deps.repository.appendCreditEntry({ id: 'grant-1', userId: USER_ID, kind: 'grant', amountMinor: 100_000, currency: 'GBP', reference: 'operator', at: '2027-01-01T00:00:00.000Z' });
    const job = await postNurseJob();

    const app = (await t.api.post('/applications').send({ jobId: job.id, mode: 'auto' }).expect(201)).body as Application;
    expect(app.statementSource).toBe('llm'); // the AI ran, it was not degraded
    expect(app.holdReasons ?? []).not.toContain('no-credit');

    const ledger = (await t.deps.repository.listCreditEntries(USER_ID)) as CreditEntry[];
    const usage = ledger.filter((e) => e.kind === 'usage');
    expect(usage.length).toBeGreaterThan(0); // statement + CV tailoring
    expect(usage.every((e) => e.amountMinor < 0 && e.currency === 'GBP')).toBe(true);
    expect(usage.map((e) => e.reference).sort()).toEqual(['cv-tailoring', 'supporting-statement']);
    expect(await t.deps.repository.creditBalanceMinor(USER_ID)).toBeLessThan(100_000);
    // The balance is exactly the grant plus every debit.
    expect(await t.deps.repository.creditBalanceMinor(USER_ID)).toBe(100_000 + usage.reduce((a, e) => a + e.amountMinor, 0));
  });

  it('with a rate card and no credit, degrades to a no-AI draft held "no-credit" (never blocks)', async () => {
    t = await createTestApp({ sources: [], llm: scriptedLlm(), config: testConfig({ employerKey: EMPLOYER_KEY, rateCard: RATE_CARD }) });
    await setUpPerson();
    const job = await postNurseJob();

    const app = (await t.api.post('/applications').send({ jobId: job.id, mode: 'auto' }).expect(201)).body as Application;
    expect(app.statementSource).toBe('fallback');
    expect(app.holdReasons).toContain('no-credit');
    expect(app.status).toBe('needs_you');
    // No AI ran, so nothing was charged; the exhausted balance stays at zero.
    expect(await t.deps.repository.creditBalanceMinor(USER_ID)).toBe(0);
    expect((await t.deps.repository.listCreditEntries(USER_ID)).length).toBe(0);
  });

  it('with no rate card, AI is free: drafts run with AI and nothing is charged', async () => {
    t = await createTestApp({ sources: [], llm: scriptedLlm(), config: testConfig({ employerKey: EMPLOYER_KEY }) });
    await setUpPerson();
    const job = await postNurseJob();

    const app = (await t.api.post('/applications').send({ jobId: job.id, mode: 'auto' }).expect(201)).body as Application;
    expect(app.statementSource).toBe('llm');
    expect(app.holdReasons ?? []).not.toContain('no-credit');
    expect(await t.deps.repository.creditBalanceMinor(USER_ID)).toBe(0);
    expect((await t.deps.repository.listCreditEntries(USER_ID)).length).toBe(0);
  });
});
