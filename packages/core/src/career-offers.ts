/**
 * JH-15 — offer comparison, as pure deterministic logic. It computes a gross annual-equivalent ONLY
 * when the pay basis is known, with explicit, editable assumptions (billable days, holidays). It
 * never estimates net/after-tax pay (no validated jurisdiction calculation here), never compares a
 * day rate to a salary without the assumptions shown, and gives no financial or legal advice. It
 * does not negotiate, accept or commit anything — it only restates what the candidate recorded.
 */

export type PayPeriod = 'year' | 'day' | 'hour';

export interface OfferComparisonInput {
  offerId: string;
  employer: string;
  amount: number;
  currency: string;
  period: PayPeriod;
  /** Editable assumptions for day/hour → annual (defaults applied when absent). */
  billableDaysPerYear?: number;
  hoursPerDay?: number;
}

export interface OfferComparison {
  offerId: string;
  employer: string;
  currency: string;
  /** Gross annual equivalent, or null when the basis is insufficient to compute honestly. */
  grossAnnualEquivalent: number | null;
  basis: string;
  assumptions: string[];
}

export const DEFAULT_BILLABLE_DAYS = 220; // ~ 260 weekdays − holiday/unpaid allowance; editable.
export const DEFAULT_HOURS_PER_DAY = 7.5;

export function compareOffers(inputs: OfferComparisonInput[]): { comparisons: OfferComparison[]; note: string } {
  const currencies = new Set(inputs.map((i) => i.currency));
  const comparisons = inputs.map((i): OfferComparison => {
    const assumptions: string[] = [];
    let grossAnnualEquivalent: number | null = null;
    let basis: string;
    if (!Number.isFinite(i.amount) || i.amount <= 0) {
      basis = 'No usable amount recorded.';
    } else if (i.period === 'year') {
      grossAnnualEquivalent = Math.round(i.amount);
      basis = 'Stated annual salary.';
    } else if (i.period === 'day') {
      const days = i.billableDaysPerYear ?? DEFAULT_BILLABLE_DAYS;
      grossAnnualEquivalent = Math.round(i.amount * days);
      basis = 'Day rate × assumed billable days.';
      assumptions.push(`Assumed ${days} billable days/year (editable; excludes holidays and unpaid gaps).`);
    } else {
      const days = i.billableDaysPerYear ?? DEFAULT_BILLABLE_DAYS;
      const hours = i.hoursPerDay ?? DEFAULT_HOURS_PER_DAY;
      grossAnnualEquivalent = Math.round(i.amount * hours * days);
      basis = 'Hourly rate × assumed hours/day × assumed billable days.';
      assumptions.push(`Assumed ${hours} hours/day and ${days} billable days/year (editable).`);
    }
    return { offerId: i.offerId, employer: i.employer, currency: i.currency, grossAnnualEquivalent, basis, assumptions };
  });
  const note = currencies.size > 1
    ? 'Offers are in different currencies — figures are not directly comparable; no exchange conversion is applied. Gross only; no tax or net estimate.'
    : 'Gross annual equivalents only, on the assumptions shown. No tax, net-pay, benefits valuation or legal advice.';
  return { comparisons, note };
}
