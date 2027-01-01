import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PaymentGatewayPort } from '@opennjob/core';
import { NOW, createTestApp, testConfig } from './helpers';
import type { TestApp } from './helpers';
import type { EmployerPaymentGateway } from '../src/stripe';

/** A fake candidate gateway that credits nothing, so the shared webhook route reaches the employer handler. */
class NoopCandidateGateway implements PaymentGatewayPort {
  readonly provider = 'stripe' as const;
  async beginTopUp() {
    return { reference: 'x', redirectUrl: 'https://example.org/x' };
  }
  async confirmTopUp() {
    return { credited: false as const };
  }
}

/** A fake employer gateway: checkout returns a URL; the webhook settles the given result. */
class FakeEmployerGateway implements EmployerPaymentGateway {
  readonly provider = 'stripe' as const;
  lastCheckout: { employerId: string; packageId: string; posts: number; amountMinor: number } | undefined;
  constructor(private readonly settle: Awaited<ReturnType<EmployerPaymentGateway['confirmEmployerPackage']>>) {}
  async beginEmployerPackage(input: { employerId: string; packageId: string; posts: number; amountMinor: number; currency: string; label: string }) {
    this.lastCheckout = { employerId: input.employerId, packageId: input.packageId, posts: input.posts, amountMinor: input.amountMinor };
    return { reference: 'cs_test_1', redirectUrl: 'https://checkout.stripe.test/session' };
  }
  async confirmEmployerPackage() {
    return this.settle;
  }
}

const TERMS = { acceptedTermsVersion: 'terms-test-1', acceptedPrivacyVersion: 'privacy-test-1' };
const REG = { email: 'jobs@acme.example.org', password: 'a-good-long-passphrase', companyName: 'Acme Care (fictional)', ...TERMS };
const JOB = { title: 'Support Worker (fictional)', description: 'A fictional vacancy. Personal care and supporting residents with daily living activities.', country: 'GB', city: 'Leeds', applyUrl: 'https://acme.example.org/apply/1' };

async function registerAndVerify(t: TestApp) {
  const reg = (await t.raw().post('/employer/auth/register').send(REG).expect(201)).body as { accessToken: string; verifyToken: string; employer: { id: string } };
  await t.raw().post('/employer/auth/verify-email').send({ token: reg.verifyToken }).expect(200);
  return reg;
}

describe('employer accounts', () => {
  let t: TestApp;
  afterEach(async () => {
    await t.app.close();
  });

  it('is dark when the flag is off: register answers 404', async () => {
    t = await createTestApp({ config: testConfig({ employerAccountsEnabled: false }) });
    await t.raw().post('/employer/auth/register').send(REG).expect(404);
  });

  describe('with the feature on (no gateway)', () => {
    beforeEach(async () => {
      t = await createTestApp({ config: testConfig({ employerAccountsEnabled: true }) });
    });

    it('registers, verifies e-mail, and starts with no credits and a free post available', async () => {
      const reg = await registerAndVerify(t);
      const me = (await t.as(reg.accessToken).get('/employer/me').expect(200)).body as { employer: { emailVerified: boolean }; balance: number; freePostAvailable: boolean; payments: { available: boolean } };
      expect(me.employer.emailVerified).toBe(true);
      expect(me.balance).toBe(0);
      expect(me.freePostAvailable).toBe(true);
      expect(me.payments.available).toBe(false);
    });

    it('refuses registration without the current terms and privacy versions', async () => {
      await t.raw().post('/employer/auth/register').send({ ...REG, acceptedTermsVersion: 'old' }).expect(400);
    });

    it('refuses a duplicate e-mail', async () => {
      await registerAndVerify(t);
      await t.raw().post('/employer/auth/register').send(REG).expect(409);
    });

    it('will not post before the e-mail is confirmed', async () => {
      const reg = (await t.raw().post('/employer/auth/register').send(REG).expect(201)).body as { accessToken: string };
      await t.as(reg.accessToken).post('/employer/me/jobs').send(JOB).expect(403);
      await t.as(reg.accessToken).post('/employer/me/free-post').send({}).expect(403);
    });

    it('grants the free post once, spends it on a job, then refuses a second post with no credit', async () => {
      const reg = await registerAndVerify(t);
      const client = t.as(reg.accessToken);
      const free = (await client.post('/employer/me/free-post').send({}).expect(200)).body as { balance: number };
      expect(free.balance).toBe(1);
      await client.post('/employer/me/free-post').send({}).expect(409); // already claimed
      const posted = (await client.post('/employer/me/jobs').send(JOB).expect(201)).body as { job: { id: string; employer: string; origin: string }; balance: number; expiresAt: string };
      expect(posted.job.employer).toBe('Acme Care (fictional)'); // name from the account, not the body
      expect(posted.job.origin).toBe('employer');
      expect(posted.balance).toBe(0);
      expect(new Date(posted.expiresAt).getTime()).toBeGreaterThan(new Date(NOW).getTime());
      // No credit left: the next post is refused.
      await client.post('/employer/me/jobs').send(JOB).expect(403);
      const me = (await client.get('/employer/me').expect(200)).body as { posts: { jobId: string; live: boolean }[] };
      expect(me.posts).toHaveLength(1);
      expect(me.posts[0]?.live).toBe(true);
    });

    it('rejects an unknown key in the body (strict schema)', async () => {
      const reg = await registerAndVerify(t);
      await t.as(reg.accessToken).post('/employer/me/jobs').send({ ...JOB, employer: 'Someone Else' }).expect(400);
    });

    it('prices packages with no VAT by default', async () => {
      const body = (await t.raw().get('/employer/packages').expect(200)).body as { vatPercent: number; packages: { id: string; netMinor: number; vatMinor: number; grossMinor: number }[] };
      expect(body.vatPercent).toBe(0);
      const single = body.packages.find((p) => p.id === 'single');
      expect(single).toMatchObject({ netMinor: 2500, vatMinor: 0, grossMinor: 2500 });
      const business = body.packages.find((p) => p.id === 'business');
      expect(business).toMatchObject({ netMinor: 30000, grossMinor: 30000 });
    });

    it('cannot buy a package in-app with no gateway configured', async () => {
      const reg = await registerAndVerify(t);
      const res = (await t.as(reg.accessToken).post('/employer/me/checkout').send({ packageId: 'single' }).expect(200)).body as { available: boolean };
      expect(res.available).toBe(false);
    });
  });

  it('adds VAT at checkout when a VAT rate is configured', async () => {
    t = await createTestApp({ config: testConfig({ employerAccountsEnabled: true, employerVatPercent: 20 }) });
    const body = (await t.raw().get('/employer/packages').expect(200)).body as { vatPercent: number; packages: { id: string; netMinor: number; vatMinor: number; grossMinor: number }[] };
    expect(body.vatPercent).toBe(20);
    const single = body.packages.find((p) => p.id === 'single');
    expect(single).toMatchObject({ netMinor: 2500, vatMinor: 500, grossMinor: 3000 });
  });

  describe('buying a package through the gateway', () => {
    const settled = { credited: true as const, employerId: '', packageId: 'team', posts: 5, reference: 'evt_team_1', settledMinor: 9500, currency: 'GBP' };

    it('opens a checkout, then credits the posts once on the webhook (idempotent)', async () => {
      // The fake settles for whichever employer registered: fill in the id after registration.
      const gateway = new FakeEmployerGateway(settled);
      t = await createTestApp({ payments: new NoopCandidateGateway(), employerPayments: gateway, config: testConfig({ employerAccountsEnabled: true }) });
      const reg = await registerAndVerify(t);
      (settled as { employerId: string }).employerId = reg.employer.id;

      const checkout = (await t.as(reg.accessToken).post('/employer/me/checkout').send({ packageId: 'team' }).expect(200)).body as { available: boolean; redirectUrl: string };
      expect(checkout.available).toBe(true);
      expect(checkout.redirectUrl).toContain('checkout.stripe.test');
      expect(gateway.lastCheckout).toMatchObject({ packageId: 'team', posts: 5, amountMinor: 9500 });

      // The webhook settles the purchase and credits 5 posts.
      const hook = (await t.raw().post('/billing/stripe/webhook').set('stripe-signature', 'sig').send({ any: 'payload' }).expect(200)).body as { credited: boolean };
      expect(hook.credited).toBe(true);
      const me1 = (await t.as(reg.accessToken).get('/employer/me').expect(200)).body as { balance: number };
      expect(me1.balance).toBe(5);

      // A replayed webhook (same event id) credits nothing more.
      const replay = (await t.raw().post('/billing/stripe/webhook').set('stripe-signature', 'sig').send({ any: 'payload' }).expect(200)).body as { credited: boolean; duplicate?: boolean };
      expect(replay.credited).toBe(false);
      const me2 = (await t.as(reg.accessToken).get('/employer/me').expect(200)).body as { balance: number };
      expect(me2.balance).toBe(5);
    });
  });

  it('keeps the realms apart: an employer token opens no candidate route, and the reverse', async () => {
    t = await createTestApp({ config: testConfig({ employerAccountsEnabled: true }) });
    const reg = await registerAndVerify(t);
    // An employer token has the wrong audience for a candidate route.
    await t.as(reg.accessToken).get('/profile').expect(401);
    // A candidate token (t.api) has the wrong audience for an employer-account route.
    await t.api.get('/employer/me').expect(401);
  });
});
