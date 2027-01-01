import { describe, expect, it } from 'vitest';
import { assessTransferWindow, computePlacementFee, computeRebate } from '../src/index';
import fee from './fixtures/permanent_fee_vectors.json';

describe('permanent placement fees (§16.3)', () => {
  it('matches the permanent-fee vector exactly (integer pence)', () => {
    const c = computePlacementFee({ salaryPence: fee.salary_pence, feeBps: fee.fee_bps, vatBps: fee.vat_bps });
    expect(c.feeExVatPence).toBe(fee.fee_ex_vat_pence); // £7,500.00
    expect(c.vatPence).toBe(fee.vat_pence); // £1,500.00
    expect(c.invoiceGrossPence).toBe(fee.invoice_gross_pence); // £9,000.00
  });

  it('matches the rebate vector: 60% credit and net fee', () => {
    const r = computeRebate(fee.fee_ex_vat_pence, fee.rebate_bps, fee.vat_bps);
    expect(r.creditExVatPence).toBe(fee.credit_ex_vat_pence); // £4,500.00
    expect(r.creditVatPence).toBe(fee.credit_vat_pence); // £900.00
    expect(r.creditGrossPence).toBe(fee.credit_gross_pence); // £5,400.00
    expect(r.netFeeExVatPence).toBe(fee.net_fee_ex_vat_pence); // £3,000.00
  });

  it('never divides to a fractional penny silently', () => {
    expect(() => computePlacementFee({ salaryPence: 1, feeBps: 1, vatBps: 2000 })).toThrow(/whole pence/);
  });

  it('a rebate cannot exceed 100%', () => {
    expect(() => computeRebate(750000, 10001, 2000)).toThrow(/100%/);
  });
});

describe('Regulation 10 transfer window (§16.3)', () => {
  it('is the later of 14 weeks from first start and 8 weeks from last worked', () => {
    const r = assessTransferWindow({ firstStartDate: '2027-01-01', lastWorkedDate: '2027-02-01' });
    // 14 weeks = 98 days from the day after first start; 8 weeks = 56 days from the day after last worked.
    expect(r.fourteenWeekEnd).toBe('2027-04-10');
    expect(r.eightWeekEnd).toBe('2027-03-30');
    expect(r.relevantPeriodEnd).toBe('2027-04-10'); // the later limb
    expect(r.requiresHumanReview).toBe(true);
  });

  it('resets where a supply gap exceeds 42 days', () => {
    expect(assessTransferWindow({ firstStartDate: '2027-01-01', lastWorkedDate: '2027-02-01', longestGapDays: 43 }).resetByGap).toBe(true);
    expect(assessTransferWindow({ firstStartDate: '2027-01-01', lastWorkedDate: '2027-02-01', longestGapDays: 42 }).resetByGap).toBe(false);
  });
});
