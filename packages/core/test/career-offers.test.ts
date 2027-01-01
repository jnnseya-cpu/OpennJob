import { describe, expect, it } from 'vitest';
import { DEFAULT_BILLABLE_DAYS, compareOffers } from '../src';

/** JH-15 offer comparison. Gross only, explicit assumptions, no net/tax, no cross-currency maths. */

describe('compareOffers', () => {
  it('computes a gross annual equivalent for a day rate with stated assumptions', () => {
    const { comparisons } = compareOffers([
      { offerId: 'o1', employer: 'Example Ltd (fictional)', amount: 50000, currency: 'GBP', period: 'year' },
      { offerId: 'o2', employer: 'Example Contract (fictional)', amount: 300, currency: 'GBP', period: 'day' },
    ]);
    expect(comparisons[0]?.grossAnnualEquivalent).toBe(50000);
    expect(comparisons[1]?.grossAnnualEquivalent).toBe(300 * DEFAULT_BILLABLE_DAYS);
    expect(comparisons[1]?.assumptions[0]).toContain('billable days');
  });

  it('flags mixed currencies and refuses a figure with no usable amount', () => {
    const { comparisons, note } = compareOffers([
      { offerId: 'o1', employer: 'A (fictional)', amount: 50000, currency: 'GBP', period: 'year' },
      { offerId: 'o2', employer: 'B (fictional)', amount: 60000, currency: 'EUR', period: 'year' },
      { offerId: 'o3', employer: 'C (fictional)', amount: 0, currency: 'GBP', period: 'year' },
    ]);
    expect(note).toContain('different currencies');
    expect(comparisons[2]?.grossAnnualEquivalent).toBeNull();
  });
});
