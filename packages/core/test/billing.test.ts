import { describe, expect, it } from 'vitest';
import { balanceOf, DEFAULT_BILLING_MARKUP, formatMinor, priceTokens, priceAcus, welcomeGrantsDue, welcomeGrantReference, topUpCreditMinor, TOP_UP_TIERS } from '../src/billing';
import { computeAcu } from '../src/usage';
import type { CreditEntry, RateCard } from '../src/billing';

// Example rates only — not a real provider rate card. £3.00 per 1M input, £15.00 per 1M
// output (in pence), marked up 4x.
const card: RateCard = { inputPerMillionMinor: 300, outputPerMillionMinor: 1500, currency: 'GBP', markup: DEFAULT_BILLING_MARKUP };

const entry = (over: Partial<CreditEntry>): CreditEntry => ({ id: 'e', userId: 'u', kind: 'usage', amountMinor: 0, currency: 'GBP', reference: 'x', at: '2027-01-01T00:00:00.000Z', ...over });

describe('priceTokens', () => {
  it('prices provider cost times the markup, in minor units', () => {
    // provider cost = (1,000,000*300 + 1,000,000*1500)/1e6 = 1800 pence; x4 = 7200.
    expect(priceTokens(1_000_000, 1_000_000, card)).toBe(7200);
  });

  it('rounds a part-penny charge up, never down', () => {
    // provider = (1000*300)/1e6 = 0.3 pence; x4 = 1.2 -> ceil 2.
    expect(priceTokens(1000, 0, card)).toBe(2);
  });

  it('is zero for an empty, negative or non-finite call', () => {
    expect(priceTokens(0, 0, card)).toBe(0);
    expect(priceTokens(-5, -5, card)).toBe(0);
    expect(priceTokens(Number.NaN, 10, { ...card, outputPerMillionMinor: 0 })).toBe(0);
  });

  it('a markup of 1 charges the provider cost with no margin', () => {
    expect(priceTokens(1_000_000, 0, { ...card, markup: 1 })).toBe(300);
  });
});

describe('priceAcus (the owner model: £1 = 100 ACU, 1 penny per ACU)', () => {
  it('charges the ACU count times the per-ACU price, rounded up', () => {
    // 1 ACU = 1,000 tokens; at 1 penny per ACU, a 2,500-token call is 2.5 ACU -> ceil(2.5) = 3 pence.
    expect(priceAcus(computeAcu(1500, 1000), 1)).toBe(3);
    // 100 ACU = 100,000 tokens = £1.00 (100 pence).
    expect(priceAcus(computeAcu(100_000, 0), 1)).toBe(100);
  });

  it('is zero for an empty, negative or non-finite call', () => {
    expect(priceAcus(0, 1)).toBe(0);
    expect(priceAcus(-5, 1)).toBe(0);
    expect(priceAcus(Number.NaN, 1)).toBe(0);
  });
});

describe('balanceOf', () => {
  it('sums the ledger: grants and top-ups add, usage spends', () => {
    expect(
      balanceOf([
        entry({ kind: 'grant', amountMinor: 1000 }),
        entry({ kind: 'usage', amountMinor: -250 }),
        entry({ kind: 'topup', amountMinor: 500 }),
        entry({ kind: 'usage', amountMinor: -7200 }),
      ]),
    ).toBe(1000 - 250 + 500 - 7200);
  });

  it('is zero for an empty ledger', () => {
    expect(balanceOf([])).toBe(0);
  });
});

describe('formatMinor', () => {
  it('shows two decimal places and the currency', () => {
    expect(formatMinor(1234, 'GBP')).toBe('12.34 GBP');
    expect(formatMinor(5, 'GBP')).toBe('0.05 GBP');
    expect(formatMinor(-250, 'GBP')).toBe('-2.50 GBP');
    expect(formatMinor(0, 'USD')).toBe('0.00 USD');
  });
});

describe('welcomeGrantsDue (free account: £1 a month for 3 months)', () => {
  const AMOUNT = 100; // £1 in pence
  it('grants the first month at account creation', () => {
    const due = welcomeGrantsDue('2027-01-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z', 3, AMOUNT, []);
    expect(due).toEqual([{ reference: 'welcome-1', amountMinor: 100 }]);
  });
  it('backfills months that have started but were not yet granted, capped at the number of months', () => {
    // Created Jan, now March: months 1, 2 and 3 are all due.
    const due = welcomeGrantsDue('2027-01-10T00:00:00.000Z', '2027-03-02T00:00:00.000Z', 3, AMOUNT, []);
    expect(due.map((d) => d.reference)).toEqual(['welcome-1', 'welcome-2', 'welcome-3']);
  });
  it('never grants more than the configured number of months', () => {
    const due = welcomeGrantsDue('2026-01-01T00:00:00.000Z', '2027-06-01T00:00:00.000Z', 3, AMOUNT, []);
    expect(due.map((d) => d.reference)).toEqual(['welcome-1', 'welcome-2', 'welcome-3']);
  });
  it('is idempotent: skips months already on the ledger', () => {
    const due = welcomeGrantsDue('2027-01-01T00:00:00.000Z', '2027-02-05T00:00:00.000Z', 3, AMOUNT, ['welcome-1']);
    expect(due.map((d) => d.reference)).toEqual(['welcome-2']);
    expect(welcomeGrantsDue('2027-01-01T00:00:00.000Z', '2027-02-05T00:00:00.000Z', 3, AMOUNT, ['welcome-1', 'welcome-2'])).toEqual([]);
  });
  it('grants nothing when the amount or month count is zero, or the clock is before creation', () => {
    expect(welcomeGrantsDue('2027-01-01T00:00:00.000Z', '2027-02-01T00:00:00.000Z', 3, 0, [])).toEqual([]);
    expect(welcomeGrantsDue('2027-01-01T00:00:00.000Z', '2027-02-01T00:00:00.000Z', 0, AMOUNT, [])).toEqual([]);
    expect(welcomeGrantsDue('2027-03-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z', 3, AMOUNT, [])).toEqual([]);
  });
  it('names each monthly reference', () => {
    expect(welcomeGrantReference(2)).toBe('welcome-2');
  });
});

describe('topUpCreditMinor (top-up tiers: £10/£20/£30 with bonus ACUs)', () => {
  it('grants exactly what was paid for the £10 tier (no bonus)', () => {
    expect(topUpCreditMinor(1000)).toBe(1000);
  });
  it('adds 10% for £20 and 20% for £30', () => {
    expect(topUpCreditMinor(2000)).toBe(2200);
    expect(topUpCreditMinor(3000)).toBe(3600);
  });
  it('grants exactly what was paid when the amount matches no tier', () => {
    expect(topUpCreditMinor(1500)).toBe(1500);
  });
  it('grants nothing for a non-positive amount', () => {
    expect(topUpCreditMinor(0)).toBe(0);
    expect(topUpCreditMinor(-5)).toBe(0);
  });
  it('exposes the three tiers', () => {
    expect(TOP_UP_TIERS.map((t) => t.payMinor)).toEqual([1000, 2000, 3000]);
  });
});
