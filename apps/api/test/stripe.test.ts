import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { StripeGateway } from '../src/stripe';
import type { FetchLike, FetchResponse } from '../src/stripe';

/**
 * StripeGateway: opening a Checkout Session and verifying a webhook signature, with no real network
 * (fetch is injected) and a fixed clock. Fictional keys and ids only — never a real Stripe secret.
 */
const WEBHOOK_SECRET = 'whsec_fictional_test_secret';
const NOW_MS = 1_700_000_000_000; // fixed clock
const nowSeconds = Math.floor(NOW_MS / 1000);

function sign(body: string, secret = WEBHOOK_SECRET, ts = nowSeconds): string {
  const v1 = createHmac('sha256', secret).update(`${ts}.${body}`, 'utf8').digest('hex');
  return `t=${ts},v1=${v1}`;
}

function fakeFetch(response: Partial<FetchResponse> & { body?: unknown }, captured?: { url?: string; body?: string; auth?: string }): FetchLike {
  return async (url, init) => {
    if (captured) {
      captured.url = url;
      captured.body = init.body;
      captured.auth = init.headers.authorization;
    }
    return {
      ok: response.ok ?? true,
      status: response.status ?? 200,
      json: async () => response.body ?? {},
    };
  };
}

function gateway(fetchImpl: FetchLike): StripeGateway {
  return new StripeGateway({ secretKey: 'sk_test_fictional', webhookSecret: WEBHOOK_SECRET, appUrl: 'https://opennjob.example/', fetch: fetchImpl, now: () => NOW_MS });
}

describe('StripeGateway.beginTopUp', () => {
  it('opens a Checkout Session for the amount and returns its id and url', async () => {
    const captured: { url?: string; body?: string; auth?: string } = {};
    const g = gateway(fakeFetch({ body: { id: 'cs_test_123', url: 'https://checkout.stripe.com/c/pay/cs_test_123' } }, captured));
    const out = await g.beginTopUp({ userId: 'user-7', amountMinor: 2500, creditMinor: 2500, currency: 'GBP' });

    expect(out).toEqual({ reference: 'cs_test_123', redirectUrl: 'https://checkout.stripe.com/c/pay/cs_test_123' });
    expect(captured.url).toBe('https://api.stripe.com/v1/checkout/sessions');
    expect(captured.auth).toBe('Bearer sk_test_fictional');
    const params = new URLSearchParams(captured.body);
    expect(params.get('mode')).toBe('payment');
    expect(params.get('client_reference_id')).toBe('user-7');
    expect(params.get('metadata[userId]')).toBe('user-7');
    expect(params.get('line_items[0][price_data][currency]')).toBe('gbp');
    expect(params.get('line_items[0][price_data][unit_amount]')).toBe('2500');
    // Absolute return URLs (Stripe requires them), built from the app URL without a trailing slash.
    expect(params.get('success_url')).toBe('https://opennjob.example/account?topup=success');
    expect(params.get('cancel_url')).toBe('https://opennjob.example/account?topup=cancelled');
  });

  it('throws when Stripe rejects the request', async () => {
    const g = gateway(fakeFetch({ ok: false, status: 402 }));
    await expect(g.beginTopUp({ userId: 'u', amountMinor: 1000, creditMinor: 1000, currency: 'GBP' })).rejects.toThrow(/checkout session/i);
  });

  it('throws when the session has no redirect URL', async () => {
    const g = gateway(fakeFetch({ body: { id: 'cs_1', url: null } }));
    await expect(g.beginTopUp({ userId: 'u', amountMinor: 1000, creditMinor: 1000, currency: 'GBP' })).rejects.toThrow(/redirect URL/i);
  });

  it('passes the processing fee on to the person: charges more than the credit, records the credit', async () => {
    const captured: { body?: string } = {};
    const g = new StripeGateway({
      secretKey: 'sk_test', webhookSecret: WEBHOOK_SECRET, appUrl: 'https://opennjob.example', now: () => NOW_MS,
      feePercent: 1.5, feeFixedMinor: 20, fetch: fakeFetch({ body: { id: 'cs_fee', url: 'https://checkout.stripe.com/cs_fee' } }, captured),
    });
    await g.beginTopUp({ userId: 'u', amountMinor: 1000, creditMinor: 1000, currency: 'GBP' }); // wants £10 credit
    const params = new URLSearchParams(captured.body);
    // charge = ceil((1000 + 20) / (1 - 0.015)) = ceil(1035.53) = 1036 pence (> 1000 credit).
    expect(params.get('line_items[0][price_data][unit_amount]')).toBe('1036');
    expect(params.get('metadata[creditMinor]')).toBe('1000');
  });

  it('charges the pay amount and records bonus credit for a tier with bonus ACUs', async () => {
    const captured: { body?: string } = {};
    const g = gateway(fakeFetch({ body: { id: 'cs_bonus', url: 'https://checkout.stripe.com/cs_bonus' } }, captured));
    await g.beginTopUp({ userId: 'u', amountMinor: 2000, creditMinor: 2200, currency: 'GBP' }); // £20 pays, +10% credit
    const params = new URLSearchParams(captured.body);
    expect(params.get('line_items[0][price_data][unit_amount]')).toBe('2000'); // charged the £20 (no fee here)
    expect(params.get('metadata[creditMinor]')).toBe('2200'); // credited 2,200 ACU
  });
});

describe('StripeGateway.confirmTopUp', () => {
  const g = gateway(fakeFetch({}));

  it('credits a genuine, paid checkout.session.completed event', async () => {
    const body = JSON.stringify({
      id: 'evt_abc',
      type: 'checkout.session.completed',
      data: { object: { payment_status: 'paid', amount_total: 5000, currency: 'gbp', metadata: { userId: 'user-9' } } },
    });
    const out = await g.confirmTopUp({ payload: { rawBody: body, signature: sign(body) } });
    expect(out).toEqual({ credited: true, userId: 'user-9', reference: 'evt_abc', settledMinor: 5000, currency: 'GBP' });
  });

  it('credits the intended amount from metadata, not the grossed-up total that was charged', async () => {
    const body = JSON.stringify({
      id: 'evt_fee',
      type: 'checkout.session.completed',
      data: { object: { payment_status: 'paid', amount_total: 1036, currency: 'gbp', metadata: { userId: 'user-fee', creditMinor: '1000' } } },
    });
    const out = await g.confirmTopUp({ payload: { rawBody: body, signature: sign(body) } });
    expect(out).toMatchObject({ credited: true, userId: 'user-fee', settledMinor: 1000 }); // 1000, not 1036
  });

  it('falls back to client_reference_id when metadata has no userId', async () => {
    const body = JSON.stringify({
      id: 'evt_ref',
      type: 'checkout.session.completed',
      data: { object: { payment_status: 'paid', amount_total: 1200, currency: 'gbp', client_reference_id: 'user-ref' } },
    });
    const out = await g.confirmTopUp({ payload: { rawBody: body, signature: sign(body) } });
    expect(out).toMatchObject({ credited: true, userId: 'user-ref', settledMinor: 1200 });
  });

  it('does not credit an unpaid session', async () => {
    const body = JSON.stringify({ id: 'evt_unpaid', type: 'checkout.session.completed', data: { object: { payment_status: 'unpaid', amount_total: 5000, currency: 'gbp', metadata: { userId: 'u' } } } });
    expect(await g.confirmTopUp({ payload: { rawBody: body, signature: sign(body) } })).toEqual({ credited: false });
  });

  it('does not credit a different event type', async () => {
    const body = JSON.stringify({ id: 'evt_other', type: 'payment_intent.succeeded', data: { object: {} } });
    expect(await g.confirmTopUp({ payload: { rawBody: body, signature: sign(body) } })).toEqual({ credited: false });
  });

  it('rejects a forged signature', async () => {
    const body = JSON.stringify({ id: 'evt_x', type: 'checkout.session.completed', data: { object: { payment_status: 'paid', amount_total: 100, currency: 'gbp', metadata: { userId: 'u' } } } });
    const forged = sign(body, 'whsec_wrong_secret');
    await expect(g.confirmTopUp({ payload: { rawBody: body, signature: forged } })).rejects.toThrow(/signature/i);
  });

  it('rejects a stale timestamp (replay window)', async () => {
    const body = JSON.stringify({ id: 'evt_old', type: 'checkout.session.completed', data: { object: { payment_status: 'paid', amount_total: 100, currency: 'gbp', metadata: { userId: 'u' } } } });
    const stale = sign(body, WEBHOOK_SECRET, nowSeconds - 4000); // older than the 300s tolerance
    await expect(g.confirmTopUp({ payload: { rawBody: body, signature: stale } })).rejects.toThrow(/tolerance/i);
  });

  it('rejects a malformed signature header', async () => {
    const body = '{}';
    await expect(g.confirmTopUp({ payload: { rawBody: body, signature: 'not-a-signature' } })).rejects.toThrow(/signature/i);
  });

  it('throws when the payload is missing body or signature', async () => {
    await expect(g.confirmTopUp({ payload: { rawBody: '{}' } })).rejects.toThrow(/missing/i);
  });
});
