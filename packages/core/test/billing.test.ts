import { describe, expect, it } from 'vitest';
import { balanceOf, DEFAULT_BILLING_MARKUP, formatMinor, priceTokens, priceAcus } from '../src/billing';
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
