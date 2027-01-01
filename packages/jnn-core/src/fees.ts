import { fail } from './validate';

/**
 * Permanent-placement recruitment fees (JNN Requirements v5, §16.2–16.3). JNN is the recruitment
 * agency; the client is the legal employer and pays a B2B introduction/recruitment fee. The
 * candidate is NEVER charged — there is no work-seeker fee anywhere in this module. All money is
 * exact integer pence; a fee is only a DRAFT obligation until finance records the real invoice, and
 * nothing here issues an invoice, moves money, or guesses a VAT treatment.
 *
 * Basis points (bps) are hundredths of a percent: 1500 bps = 15%, 2000 bps = 20% VAT.
 */
export interface FeeInputs {
  /** Agreed contractual gross annual base salary (or fixed fee base), in pence. */
  salaryPence: number;
  /** Signed fee rate in basis points of the salary base. */
  feeBps: number;
  /** Applicable VAT rate in basis points (e.g. 2000 = 20%). */
  vatBps: number;
}

export interface FeeComputation {
  feeExVatPence: number;
  vatPence: number;
  invoiceGrossPence: number;
}

function requireNonNegInt(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 0) fail(name, 'must be a non-negative integer (pence or basis points)');
  return value;
}

/** Exact `floor`-free integer pence: value × bps / 10000, rejecting any non-exact division. */
function applyBps(pence: number, bps: number, name: string): number {
  const product = pence * bps;
  if (product % 10000 !== 0) fail(name, 'fee does not divide to whole pence; finance must confirm the exact rounded amount');
  return product / 10000;
}

/** The draft placement fee and VAT on the agreed salary base. */
export function computePlacementFee(input: FeeInputs): FeeComputation {
  const salary = requireNonNegInt(input.salaryPence, 'salaryPence');
  const feeBps = requireNonNegInt(input.feeBps, 'feeBps');
  const vatBps = requireNonNegInt(input.vatBps, 'vatBps');
  const feeExVatPence = applyBps(salary, feeBps, 'feeBps');
  const vatPence = applyBps(feeExVatPence, vatBps, 'vatBps');
  return { feeExVatPence, vatPence, invoiceGrossPence: feeExVatPence + vatPence };
}

export interface RebateComputation {
  creditExVatPence: number;
  creditVatPence: number;
  creditGrossPence: number;
  netFeeExVatPence: number;
}

/**
 * A contractual guarantee rebate/credit against a placement fee (e.g. an early leaver within the
 * guarantee window). Payment and credit balances are tracked separately from net revenue; this is a
 * draft for finance and human review, never an automatic credit.
 */
export function computeRebate(feeExVatPence: number, rebateBps: number, vatBps: number): RebateComputation {
  const fee = requireNonNegInt(feeExVatPence, 'feeExVatPence');
  const rebate = requireNonNegInt(rebateBps, 'rebateBps');
  if (rebate > 10000) fail('rebateBps', 'a rebate cannot exceed 100%');
  const creditExVatPence = applyBps(fee, rebate, 'rebateBps');
  const creditVatPence = applyBps(creditExVatPence, requireNonNegInt(vatBps, 'vatBps'), 'vatBps');
  return {
    creditExVatPence,
    creditVatPence,
    creditGrossPence: creditExVatPence + creditVatPence,
    netFeeExVatPence: fee - creditExVatPence,
  };
}

/**
 * Conduct Regulations 2003, Regulation 10 statutory transfer-fee window (GB employment business).
 * The relevant period is the LATER of 14 weeks from the day after the worker first started with the
 * hirer, and 8 weeks from the day after the last day worked — and the whole assessment RESETS where
 * there has been a gap of more than 42 days in supply. This computes dates only; it never decides a
 * fee. A qualified human reviewer signs the outcome (§16.3).
 *
 * Dates are ISO yyyy-mm-dd; times are ignored. The 42-day gap is assessed against the supplied
 * most-recent gap length in days.
 */
export interface TransferWindowInputs {
  firstStartDate: string;
  lastWorkedDate: string;
  /** The longest continuous gap in supply, in days, if any (to apply the >42-day reset rule). */
  longestGapDays?: number;
}

export interface TransferWindowResult {
  /** End of the 14-weeks-from-first-start limb. */
  fourteenWeekEnd: string;
  /** End of the 8-weeks-from-last-worked limb. */
  eightWeekEnd: string;
  /** The later of the two limbs — the statutory relevant-period end. */
  relevantPeriodEnd: string;
  /** True when a >42-day gap means the prior supply no longer counts and the assessment resets. */
  resetByGap: boolean;
  /** Always true — a human reviewer must confirm the actual legal outcome. */
  requiresHumanReview: true;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function parseDate(value: string, name: string): number {
  if (!DATE.test(value)) fail(name, 'must be an ISO date yyyy-mm-dd');
  const ms = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(ms)) fail(name, 'is not a valid date');
  return ms;
}

function addDaysIso(ms: number, days: number): string {
  const d = new Date(ms + days * 86400000);
  return d.toISOString().slice(0, 10);
}

export function assessTransferWindow(input: TransferWindowInputs): TransferWindowResult {
  const first = parseDate(input.firstStartDate, 'firstStartDate');
  const last = parseDate(input.lastWorkedDate, 'lastWorkedDate');
  // "from the day after" → start counting at +1 day, then add the whole weeks.
  const fourteenWeekEnd = addDaysIso(first, 1 + 14 * 7);
  const eightWeekEnd = addDaysIso(last, 1 + 8 * 7);
  const relevantPeriodEnd = Date.parse(`${fourteenWeekEnd}T00:00:00Z`) >= Date.parse(`${eightWeekEnd}T00:00:00Z`) ? fourteenWeekEnd : eightWeekEnd;
  const gap = input.longestGapDays ?? 0;
  if (!Number.isInteger(gap) || gap < 0) fail('longestGapDays', 'must be a non-negative integer');
  return { fourteenWeekEnd, eightWeekEnd, relevantPeriodEnd, resetByGap: gap > 42, requiresHumanReview: true };
}
