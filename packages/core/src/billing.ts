/**
 * Billing for OpennJob's pay-as-you-go AI usage.
 *
 * Money is held as an integer number of minor units (pence, cents, ...) of a single
 * configured currency, never a float, so sums never drift. The price a person pays for AI
 * usage is a markup over the AI provider's own token cost; the owner's decision is 4x. The
 * provider's token rates are a commercial input the owner supplies as configuration
 * (`RateCard`); this module invents none, and when no rate card is configured the API
 * treats usage as free (see deps.ts / services.ts).
 *
 * OpennJob is pay-as-you-go. JNN Workforce Solutions is a separate, free product and never
 * carries a rate card, so nothing here ever charges a JNN application.
 */

/** The owner's default markup over provider cost. */
export const DEFAULT_BILLING_MARKUP = 4;

export interface RateCard {
  /** The provider's cost of 1,000,000 input tokens, in minor units of `currency`. */
  inputPerMillionMinor: number;
  /** The provider's cost of 1,000,000 output tokens, in minor units of `currency`. */
  outputPerMillionMinor: number;
  /** ISO 4217 code, e.g. `GBP`. One currency for the whole ledger. */
  currency: string;
  /** What the person pays per unit of the provider's cost. The owner's decision is 4. */
  markup: number;
  /**
   * When set, usage is charged per ACU at this many minor units per ACU, instead of `markup` ×
   * provider token cost. This is the owner's published model: £1 = 100 ACU, i.e. 1 penny per ACU
   * (`acuPriceMinor = 1`), a price that already bakes in the 4× markup over the provider's cost.
   * One ACU is 1,000 tokens (`computeAcu`).
   */
  acuPriceMinor?: number;
}

/**
 * The price to the person for one LLM call when charging per ACU, in minor units, rounded up (never
 * round a charge down). Negative or non-finite ACU counts are treated as zero.
 */
export function priceAcus(acus: number, acuPriceMinor: number): number {
  const units = Number.isFinite(acus) && acus > 0 ? acus : 0;
  const priced = units * acuPriceMinor;
  return priced > 0 ? Math.ceil(priced) : 0;
}

/**
 * The price to the person for one LLM call, in minor units, rounded up to the next minor unit
 * (never round a charge down). Negative or non-finite token counts are treated as zero.
 */
export function priceTokens(inputTokens: number, outputTokens: number, card: RateCard): number {
  const input = Number.isFinite(inputTokens) && inputTokens > 0 ? inputTokens : 0;
  const output = Number.isFinite(outputTokens) && outputTokens > 0 ? outputTokens : 0;
  const providerMinor = (input * card.inputPerMillionMinor + output * card.outputPerMillionMinor) / 1_000_000;
  const priced = providerMinor * card.markup;
  return priced > 0 ? Math.ceil(priced) : 0;
}

/** The ledger reference of the nth monthly welcome grant (1-based), e.g. `welcome-1`. */
export function welcomeGrantReference(monthNumber: number): string {
  return `welcome-${monthNumber}`;
}

/**
 * The monthly welcome grants a free account is due but has not yet received: `amountMinor` of credit
 * each calendar month for the first `months` months after the account was created (the owner's offer
 * is £1 a month for 3 months). Returns one entry per month that has started and is not already in
 * `granted`, capped at `months`. Pure and idempotent: pass the references already on the ledger.
 */
export function welcomeGrantsDue(
  createdAtISO: string,
  nowISO: string,
  months: number,
  amountMinor: number,
  granted: Iterable<string>,
): { reference: string; amountMinor: number }[] {
  if (!Number.isFinite(amountMinor) || amountMinor <= 0 || !Number.isFinite(months) || months <= 0) return [];
  const created = new Date(createdAtISO);
  const now = new Date(nowISO);
  if (Number.isNaN(created.getTime()) || Number.isNaN(now.getTime())) return [];
  const monthsElapsed = (now.getUTCFullYear() - created.getUTCFullYear()) * 12 + (now.getUTCMonth() - created.getUTCMonth());
  if (monthsElapsed < 0) return [];
  const highest = Math.min(monthsElapsed, months - 1); // 0-based index of the most recent month due
  const have = new Set(granted);
  const due: { reference: string; amountMinor: number }[] = [];
  for (let m = 0; m <= highest; m += 1) {
    const reference = welcomeGrantReference(m + 1);
    if (!have.has(reference)) due.push({ reference, amountMinor });
  }
  return due;
}

/**
 * The top-up tiers the person chooses from. `payMinor` is the headline price (the processing fee is
 * added on top at checkout); `bonusPercent` is extra credit (ACUs) on top of the base, the owner's
 * offer: £10 = 1000 ACU (no bonus), £20 = 10% more, £30 = 20% more. Credit is granted in minor units
 * and, at the £1 = 100 ACU price, 1p of credit is 1 ACU, so 10% more credit is 10% more ACUs.
 */
export interface TopUpTier {
  payMinor: number;
  bonusPercent: number;
}

export const TOP_UP_TIERS: readonly TopUpTier[] = [
  { payMinor: 1000, bonusPercent: 0 },
  { payMinor: 2000, bonusPercent: 10 },
  { payMinor: 3000, bonusPercent: 20 },
];

/**
 * The credit (minor units) a top-up of `payMinor` grants: the amount paid plus the bonus of the
 * matching tier. A payment that matches no tier grants exactly what was paid (no bonus). Never less
 * than the amount paid.
 */
export function topUpCreditMinor(payMinor: number, tiers: readonly TopUpTier[] = TOP_UP_TIERS): number {
  if (!Number.isFinite(payMinor) || payMinor <= 0) return 0;
  const tier = tiers.find((t) => t.payMinor === payMinor);
  const bonus = tier && tier.bonusPercent > 0 ? tier.bonusPercent : 0;
  return Math.round(payMinor * (1 + bonus / 100));
}

export type CreditEntryKind = 'grant' | 'topup' | 'usage' | 'refund' | 'adjustment';

/**
 * One line of a person's credit ledger. The balance is the sum of `amountMinor`. `reference`
 * is a short code only (a purpose such as `supporting-statement`, or a grant reason) — never
 * personal data, a statement, a CV or a token.
 */
export interface CreditEntry {
  id: string;
  userId: string;
  kind: CreditEntryKind;
  /**
   * Minor units. Positive adds credit (`grant`, `topup`, `refund`); negative spends it
   * (`usage`); either sign for an `adjustment`.
   */
  amountMinor: number;
  currency: string;
  reference: string;
  at: string;
}

/** The balance (minor units) from a person's ledger entries. */
export function balanceOf(entries: readonly CreditEntry[]): number {
  return entries.reduce((sum, e) => sum + Math.round(e.amountMinor), 0);
}

/**
 * A positive amount of minor units formatted for display in one currency, e.g. 1234 in GBP
 * becomes `12.34`. Display only; never use the string in a sum. Currencies without minor
 * units are out of scope (the ledger assumes two decimal places).
 */
export function formatMinor(amountMinor: number, currency: string): string {
  const sign = amountMinor < 0 ? '-' : '';
  const abs = Math.abs(Math.round(amountMinor));
  const major = Math.floor(abs / 100);
  const minor = abs % 100;
  return `${sign}${major}.${minor.toString().padStart(2, '0')} ${currency}`;
}

/**
 * ===================== PAYMENT GATEWAY — SEAM ONLY, NOT CONNECTED =====================
 * Top-ups add credit by taking a real payment. The gateways the owner named — Stripe,
 * BitriPay and KODA — are NOT integrated here and their real APIs are not described in this
 * codebase. This interface states only what OpennJob needs from a gateway, in OpennJob's own
 * terms. A developer writes one adapter per provider against that provider's actual API and
 * may reshape this interface to fit. There is deliberately no implementation and no fake: a
 * top-up cannot take money until an adapter is written, reviewed and connected. Until then,
 * credit is added only by an operator grant.
 * =====================================================================================
 */
export interface PaymentGatewayPort {
  readonly provider: 'stripe' | 'bitripay' | 'koda';
  /**
   * Begin a top-up; returns where to send the person to pay and a reference to reconcile.
   * `amountMinor` is what the person pays (the fee pass-through is added on top); `creditMinor` is
   * the credit to grant on settlement — equal to `amountMinor` for a plain top-up, more when a tier
   * carries bonus ACUs (`topUpCreditMinor`). The gateway charges for `amountMinor` (+ fee) and
   * records `creditMinor` so the webhook credits the bonus-adjusted amount.
   */
  beginTopUp(input: { userId: string; amountMinor: number; creditMinor: number; currency: string }): Promise<{ reference: string; redirectUrl: string }>;
  /**
   * Confirm a gateway callback (webhook) is genuine and settled. `payload` is the provider's raw
   * signed notification. On a genuine, paid top-up it returns whom to credit, how much, and a
   * globally unique `reference` (the provider's event id) the caller keys on so a replayed webhook
   * credits only once. A well-formed notification that is not a settled top-up (a different event
   * type, or an unpaid session) returns `credited: false` and nothing is charged. A forged or
   * malformed notification (bad signature, stale timestamp) throws.
   */
  confirmTopUp(input: { payload: unknown }): Promise<
    | { credited: true; userId: string; reference: string; settledMinor: number; currency: string }
    | { credited: false }
  >;
}
