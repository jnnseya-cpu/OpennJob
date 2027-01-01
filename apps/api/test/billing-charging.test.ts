import { afterEach, describe, expect, it } from 'vitest';
import type { Application, CreditEntry, Job, PaymentGatewayPort, RateCard } from '@opennjob/core';
import { PASSPORT, PROFILE, USER_ID, createTestApp, testConfig } from './helpers';
import { scriptedLlm } from './helpers';
import type { TestApp } from './helpers';

/** A payment gateway stand-in: no real network or signatures (those are tested in stripe.test.ts). */
class FakeGateway implements PaymentGatewayPort {
  readonly provider = 'stripe' as const;
  constructor(private readonly behaviour: { throws?: boolean; result?: Awaited<ReturnType<PaymentGatewayPort['confirmTopUp']>> }) {}
  async beginTopUp() {
    return { reference: 'cs_test_1', redirectUrl: 'https://pay.example.org/cs_test_1' };
  }
  async confirmTopUp() {
    if (this.behaviour.throws) throw new Error('bad signature');
    return this.behaviour.result ?? { credited: false as const };
  }
}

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

  it('charges per ACU when the rate card sets an ACU price (£1 = 100 ACU)', async () => {
    const ACU_CARD: RateCard = { inputPerMillionMinor: 0, outputPerMillionMinor: 0, currency: 'GBP', markup: 4, acuPriceMinor: 1 };
    t = await createTestApp({ sources: [], llm: scriptedLlm(), config: testConfig({ employerKey: EMPLOYER_KEY, rateCard: ACU_CARD }) });
    await setUpPerson();
    await t.deps.repository.appendCreditEntry({ id: 'grant-acu', userId: USER_ID, kind: 'grant', amountMinor: 100_000, currency: 'GBP', reference: 'operator', at: '2027-01-01T00:00:00.000Z' });
    const job = await postNurseJob();

    const app = (await t.api.post('/applications').send({ jobId: job.id, mode: 'auto' }).expect(201)).body as Application;
    expect(app.statementSource).toBe('llm');

    const usage = (await t.deps.repository.listCreditEntries(USER_ID) as CreditEntry[]).filter((e) => e.kind === 'usage');
    expect(usage.length).toBeGreaterThan(0);
    // Each debit is a whole number of pence (1 penny per ACU, rounded up) and the balance reconciles.
    expect(usage.every((e) => e.amountMinor < 0 && Number.isInteger(e.amountMinor) && e.currency === 'GBP')).toBe(true);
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

describe('free-account welcome credit (£1 a month for 3 months)', () => {
  it('grants the first month on the account and is idempotent across views', async () => {
    t = await createTestApp({
      sources: [],
      config: testConfig({ rateCard: RATE_CARD, welcomeCreditMinor: 100, welcomeCreditMonths: 3 }),
    });
    expect(await t.deps.repository.creditBalanceMinor(USER_ID)).toBe(0);

    const first = (await t.api.get('/billing').expect(200)).body as { balanceMinor: number; entries: CreditEntry[] };
    expect(first.balanceMinor).toBe(100);
    const grants = first.entries.filter((e) => e.kind === 'grant');
    expect(grants.map((g) => g.reference)).toEqual(['welcome-1']);

    // Viewing again does not grant a second time (the clock has not advanced a month).
    await t.api.get('/billing').expect(200);
    expect(await t.deps.repository.creditBalanceMinor(USER_ID)).toBe(100);
    const ledger = (await t.deps.repository.listCreditEntries(USER_ID)) as CreditEntry[];
    expect(ledger.filter((e) => e.kind === 'grant' && e.reference === 'welcome-1')).toHaveLength(1);
  });

  it('grants nothing when billing is off (no rate card) — there is nothing to spend it on', async () => {
    t = await createTestApp({ sources: [], config: testConfig({ welcomeCreditMinor: 100, welcomeCreditMonths: 3 }) });
    await t.api.get('/billing').expect(200);
    expect(await t.deps.repository.creditBalanceMinor(USER_ID)).toBe(0);
  });
});

describe('gateway top-up webhook', () => {
  const settled = { credited: true as const, userId: USER_ID, reference: 'evt_settled_1', settledMinor: 5000, currency: 'GBP' };

  it('credits the person once for a settled top-up, and is idempotent on a replay', async () => {
    t = await createTestApp({ sources: [], payments: new FakeGateway({ result: settled }), config: testConfig({ rateCard: RATE_CARD }) });
    expect(await t.deps.repository.creditBalanceMinor(USER_ID)).toBe(0);

    // The webhook is public (no token): the gateway's signed notification is the authentication.
    const first = (await t.raw().post('/billing/stripe/webhook').send({ id: 'evt_settled_1', type: 'checkout.session.completed' }).expect(200)).body;
    expect(first).toMatchObject({ ok: true, credited: true });
    expect(await t.deps.repository.creditBalanceMinor(USER_ID)).toBe(5000);

    // A replayed delivery carries the same event id -> no double credit.
    const replay = (await t.raw().post('/billing/stripe/webhook').send({ id: 'evt_settled_1', type: 'checkout.session.completed' }).expect(200)).body;
    expect(replay).toMatchObject({ ok: true, credited: false, duplicate: true });
    expect(await t.deps.repository.creditBalanceMinor(USER_ID)).toBe(5000);

    const ledger = (await t.deps.repository.listCreditEntries(USER_ID)) as CreditEntry[];
    const topups = ledger.filter((e) => e.kind === 'topup');
    expect(topups).toHaveLength(1);
    expect(topups[0]).toMatchObject({ amountMinor: 5000, currency: 'GBP', reference: 'evt_settled_1' });
  });

  it('acknowledges a non-settling event without crediting', async () => {
    t = await createTestApp({ sources: [], payments: new FakeGateway({ result: { credited: false } }), config: testConfig({ rateCard: RATE_CARD }) });
    const res = (await t.raw().post('/billing/stripe/webhook').send({ id: 'evt_x', type: 'payment_intent.created' }).expect(200)).body;
    expect(res).toMatchObject({ ok: true, credited: false });
    expect(await t.deps.repository.creditBalanceMinor(USER_ID)).toBe(0);
  });

  it('rejects a notification that fails verification with 400', async () => {
    t = await createTestApp({ sources: [], payments: new FakeGateway({ throws: true }), config: testConfig({ rateCard: RATE_CARD }) });
    await t.raw().post('/billing/stripe/webhook').send({ id: 'evt_forged', type: 'checkout.session.completed' }).expect(400);
    expect(await t.deps.repository.creditBalanceMinor(USER_ID)).toBe(0);
  });

  it('returns 404 when no gateway is configured', async () => {
    t = await createTestApp({ sources: [], config: testConfig({ rateCard: RATE_CARD }) });
    await t.raw().post('/billing/stripe/webhook').send({ id: 'evt_none', type: 'checkout.session.completed' }).expect(404);
  });
});
