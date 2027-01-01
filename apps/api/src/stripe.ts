import { createHmac, timingSafeEqual } from 'node:crypto';
import type { PaymentGatewayPort } from '@opennjob/core';

/**
 * Stripe payment gateway for credit top-ups, implementing the core `PaymentGatewayPort` seam.
 *
 * It talks to Stripe over HTTPS directly (no SDK dependency): `beginTopUp` opens a hosted Checkout
 * Session for a one-off payment of the requested amount, and `confirmTopUp` verifies an incoming
 * webhook's signature (HMAC-SHA256, the documented scheme) before trusting it. Stripe is the source
 * of truth for the settled amount and for who paid (carried on the session), so a forged webhook is
 * rejected at the signature and an unexpected event credits nothing.
 *
 * No secret is logged. The caller keys credit on the returned `reference` (the Stripe event id) so a
 * replayed webhook credits only once.
 */
/**
 * What the employer-accounts feature needs from a payment gateway, in OpennJob's own terms: open a
 * checkout for a job-posting package, and confirm the settlement webhook. StripeGateway implements
 * both (and the core PaymentGatewayPort for candidate top-ups); the same instance serves all three.
 */
export interface EmployerPaymentGateway {
  readonly provider: 'stripe' | 'bitripay' | 'koda';
  beginEmployerPackage(input: { employerId: string; packageId: string; posts: number; amountMinor: number; currency: string; label: string }): Promise<{ reference: string; redirectUrl: string }>;
  confirmEmployerPackage(input: { payload: unknown }): Promise<
    { credited: true; employerId: string; packageId: string; posts: number; reference: string; settledMinor: number; currency: string } | { credited: false }
  >;
}

export interface FetchResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}
export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<FetchResponse>;

export interface StripeGatewayDeps {
  /** Stripe secret key (sk_live_… / sk_test_…). Never logged. */
  secretKey: string;
  /** Webhook signing secret (whsec_…) used to verify notifications. Never logged. */
  webhookSecret: string;
  /** The candidate app's public URL; Stripe returns the person here after paying. */
  appUrl: string;
  /** Injectable for tests; defaults to the global fetch. */
  fetch?: FetchLike;
  /** Injectable clock in ms for tests; defaults to Date.now. */
  now?: () => number;
  /** Max age of a webhook signature, in seconds (replay window). Default 300. */
  toleranceSeconds?: number;
  /**
   * The payment processing fee passed on to the person, so the amount they ask to add is the credit
   * they receive and the fee is added on top at the till. Percent of the charge plus a fixed part
   * in minor units; the charge is grossed up so that, after the fee, the requested credit remains.
   * Both default to 0 (no fee added). Set them to your gateway's own pricing.
   */
  feePercent?: number;
  feeFixedMinor?: number;
}

interface StripeCheckoutSession {
  id: string;
  url: string | null;
}
interface StripeWebhookEvent {
  id: string;
  type: string;
  data: {
    object: {
      payment_status?: string;
      amount_total?: number;
      currency?: string;
      client_reference_id?: string | null;
      metadata?: Record<string, string> | null;
    };
  };
}

const STRIPE_API = 'https://api.stripe.com/v1/checkout/sessions';

export class StripeGateway implements PaymentGatewayPort {
  readonly provider = 'stripe' as const;
  private readonly secretKey: string;
  private readonly webhookSecret: string;
  private readonly appUrl: string;
  private readonly fetchImpl: FetchLike;
  private readonly now: () => number;
  private readonly tolerance: number;
  private readonly feePercent: number;
  private readonly feeFixedMinor: number;

  constructor(deps: StripeGatewayDeps) {
    this.secretKey = deps.secretKey;
    this.webhookSecret = deps.webhookSecret;
    this.appUrl = deps.appUrl.replace(/\/+$/, '');
    this.fetchImpl = deps.fetch ?? ((url, init) => fetch(url, init) as unknown as Promise<FetchResponse>);
    this.now = deps.now ?? (() => Date.now());
    this.tolerance = deps.toleranceSeconds ?? 300;
    this.feePercent = Number.isFinite(deps.feePercent) && (deps.feePercent ?? 0) >= 0 && (deps.feePercent ?? 0) < 100 ? (deps.feePercent as number) : 0;
    this.feeFixedMinor = Number.isFinite(deps.feeFixedMinor) && (deps.feeFixedMinor ?? 0) >= 0 ? Math.round(deps.feeFixedMinor as number) : 0;
  }

  /**
   * Gross up a requested credit so that, after the processing fee, the requested amount remains.
   * charge = ceil((credit + fixed) / (1 − percent/100)). With no fee configured the charge equals
   * the credit.
   */
  private grossUp(creditMinor: number): number {
    if (this.feePercent === 0 && this.feeFixedMinor === 0) return creditMinor;
    return Math.ceil((creditMinor + this.feeFixedMinor) / (1 - this.feePercent / 100));
  }

  async beginTopUp(input: { userId: string; amountMinor: number; creditMinor: number; currency: string }): Promise<{ reference: string; redirectUrl: string }> {
    // The person pays `amountMinor` (the headline price) and the processing fee is added on top at
    // the till; on settlement they receive `creditMinor` of credit — the same as the pay for a plain
    // top-up, more when the chosen tier carries bonus ACUs.
    const creditMinor = Number.isInteger(input.creditMinor) && input.creditMinor > 0 ? input.creditMinor : input.amountMinor;
    const chargeMinor = this.grossUp(input.amountMinor);
    const params = new URLSearchParams();
    params.set('mode', 'payment');
    params.set('success_url', `${this.appUrl}/account?topup=success`);
    params.set('cancel_url', `${this.appUrl}/account?topup=cancelled`);
    params.set('client_reference_id', input.userId);
    params.set('metadata[userId]', input.userId);
    params.set('metadata[creditMinor]', String(creditMinor)); // credit the person gets, net of the fee
    params.set('line_items[0][quantity]', '1');
    params.set('line_items[0][price_data][currency]', input.currency.toLowerCase());
    params.set('line_items[0][price_data][unit_amount]', String(chargeMinor));
    params.set('line_items[0][price_data][product_data][name]', chargeMinor > input.amountMinor ? 'OpennJob credit (incl. payment fee)' : 'OpennJob credit');

    const res = await this.fetchImpl(STRIPE_API, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.secretKey}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
    if (!res.ok) throw new Error(`stripe: could not open a checkout session (HTTP ${res.status})`);
    const session = (await res.json()) as StripeCheckoutSession;
    if (!session.url) throw new Error('stripe: checkout session has no redirect URL');
    return { reference: session.id, redirectUrl: session.url };
  }

  async confirmTopUp(input: { payload: unknown }): Promise<
    { credited: true; userId: string; reference: string; settledMinor: number; currency: string } | { credited: false }
  > {
    const payload = input.payload as { rawBody?: unknown; signature?: unknown } | null;
    const rawBody = typeof payload?.rawBody === 'string' ? payload.rawBody : null;
    const signature = typeof payload?.signature === 'string' ? payload.signature : null;
    if (rawBody === null || signature === null) throw new Error('stripe: webhook payload missing body or signature');

    this.verifySignature(rawBody, signature); // throws on a forged or stale notification

    let event: StripeWebhookEvent;
    try {
      event = JSON.parse(rawBody) as StripeWebhookEvent;
    } catch {
      throw new Error('stripe: webhook body is not valid JSON');
    }
    if (event.type !== 'checkout.session.completed') return { credited: false };
    const session = event.data?.object ?? {};
    if (session.payment_status !== 'paid') return { credited: false };
    // An employer package purchase is settled by confirmEmployerPackage, not here: never credit it
    // to a candidate account (its client_reference_id is an employer id, not a user id).
    if (session.metadata?.kind === 'employer-package') return { credited: false };

    const userId = session.metadata?.userId ?? session.client_reference_id ?? null;
    // Credit the amount the person asked for (net of the fee they also paid), not the grossed-up
    // total Stripe charged. Fall back to the charged total if the credit note is somehow absent.
    const creditFromMeta = Number(session.metadata?.creditMinor);
    const settledMinor = Number.isInteger(creditFromMeta) && creditFromMeta > 0 ? creditFromMeta : session.amount_total;
    const currency = (session.currency ?? '').toUpperCase();
    if (!userId || typeof settledMinor !== 'number' || !Number.isInteger(settledMinor) || settledMinor <= 0 || !/^[A-Z]{3}$/.test(currency)) {
      return { credited: false };
    }
    return { credited: true, userId, reference: event.id, settledMinor, currency };
  }

  /**
   * Begin an employer job-posting package purchase. Opens a hosted Checkout Session charging
   * `amountMinor` (the package price plus any VAT, computed by the caller). The session carries
   * `kind=employer-package` and the employer id, package id and post count in metadata, so the
   * webhook credits the right employer's post-credit ledger and never a candidate account.
   */
  async beginEmployerPackage(input: { employerId: string; packageId: string; posts: number; amountMinor: number; currency: string; label: string }): Promise<{ reference: string; redirectUrl: string }> {
    const params = new URLSearchParams();
    params.set('mode', 'payment');
    params.set('success_url', `${this.appUrl}/employers/dashboard/?buy=success`);
    params.set('cancel_url', `${this.appUrl}/employers/dashboard/?buy=cancelled`);
    params.set('client_reference_id', input.employerId);
    params.set('metadata[kind]', 'employer-package');
    params.set('metadata[employerId]', input.employerId);
    params.set('metadata[packageId]', input.packageId);
    params.set('metadata[posts]', String(input.posts));
    params.set('line_items[0][quantity]', '1');
    params.set('line_items[0][price_data][currency]', input.currency.toLowerCase());
    params.set('line_items[0][price_data][unit_amount]', String(input.amountMinor));
    params.set('line_items[0][price_data][product_data][name]', input.label);

    const res = await this.fetchImpl(STRIPE_API, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.secretKey}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
    if (!res.ok) throw new Error(`stripe: could not open an employer checkout session (HTTP ${res.status})`);
    const session = (await res.json()) as StripeCheckoutSession;
    if (!session.url) throw new Error('stripe: employer checkout session has no redirect URL');
    return { reference: session.id, redirectUrl: session.url };
  }

  /**
   * Confirm an employer-package webhook. Verifies the signature (forged or stale → throws), then
   * returns the employer to credit, the package, the post count and the globally unique event id
   * (keyed on for idempotency). A notification that is not a settled employer-package purchase
   * returns `credited: false` and nothing is credited.
   */
  async confirmEmployerPackage(input: { payload: unknown }): Promise<
    { credited: true; employerId: string; packageId: string; posts: number; reference: string; settledMinor: number; currency: string } | { credited: false }
  > {
    const payload = input.payload as { rawBody?: unknown; signature?: unknown } | null;
    const rawBody = typeof payload?.rawBody === 'string' ? payload.rawBody : null;
    const signature = typeof payload?.signature === 'string' ? payload.signature : null;
    if (rawBody === null || signature === null) throw new Error('stripe: webhook payload missing body or signature');
    this.verifySignature(rawBody, signature);

    let event: StripeWebhookEvent;
    try {
      event = JSON.parse(rawBody) as StripeWebhookEvent;
    } catch {
      throw new Error('stripe: webhook body is not valid JSON');
    }
    if (event.type !== 'checkout.session.completed') return { credited: false };
    const session = event.data?.object ?? {};
    if (session.payment_status !== 'paid') return { credited: false };
    if (session.metadata?.kind !== 'employer-package') return { credited: false };

    const employerId = session.metadata?.employerId ?? session.client_reference_id ?? null;
    const packageId = session.metadata?.packageId ?? null;
    const posts = Number(session.metadata?.posts);
    const settledMinor = session.amount_total;
    const currency = (session.currency ?? '').toUpperCase();
    if (!employerId || !packageId || !Number.isInteger(posts) || posts <= 0 || typeof settledMinor !== 'number' || !Number.isInteger(settledMinor) || settledMinor <= 0 || !/^[A-Z]{3}$/.test(currency)) {
      return { credited: false };
    }
    return { credited: true, employerId, packageId, posts, reference: event.id, settledMinor, currency };
  }

  /** Verify Stripe's `Stripe-Signature` header (scheme: `t=<ts>,v1=<hex hmac of "ts.body">`). */
  private verifySignature(rawBody: string, signatureHeader: string): void {
    const parts = signatureHeader.split(',').map((s) => s.trim());
    const timestampPart = parts.find((p) => p.startsWith('t='))?.slice(2);
    const signatures = parts.filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
    if (!timestampPart || signatures.length === 0) throw new Error('stripe: malformed signature header');

    const timestamp = Number(timestampPart);
    if (!Number.isFinite(timestamp)) throw new Error('stripe: signature timestamp is not a number');
    const ageSeconds = Math.abs(this.now() / 1000 - timestamp);
    if (ageSeconds > this.tolerance) throw new Error('stripe: signature timestamp is outside the tolerance window');

    const expected = Buffer.from(createHmac('sha256', this.webhookSecret).update(`${timestampPart}.${rawBody}`, 'utf8').digest('hex'), 'hex');
    const matches = signatures.some((sig) => {
      let candidate: Buffer;
      try {
        candidate = Buffer.from(sig, 'hex');
      } catch {
        return false;
      }
      return candidate.length === expected.length && timingSafeEqual(candidate, expected);
    });
    if (!matches) throw new Error('stripe: signature verification failed');
  }
}
