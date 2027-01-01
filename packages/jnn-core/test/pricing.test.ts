import { describe, expect, it } from 'vitest';
import { clearsMarginFloor, fundingGapMinor, minRateMinor, validateCommercialGate } from '../src/pricing';
import fixture from './fixtures/pricing_solvency_test_vectors.json';

const fx = fixture as unknown as {
  pricing: Array<{ cost_minor: number; billable_units: number; margin_floor_bps: number; rate_minor: number; expect_min_rate_minor: number; expect_pass: boolean }>;
  cash: Array<{ opening_minor: number; reserve_minor: number; weekly_cost_minor: number; weekly_receipt_minor: number; first_receipt_week: number; weeks: number; cleared_extra_minor: number; expected_gap_minor: number }>;
  gate: Record<string, unknown>;
};

describe('V7 margin floor (§V7 R-T111)', () => {
  it('matches every reference min-rate and pass/fail', () => {
    for (const t of fx.pricing) {
      expect(minRateMinor(t.cost_minor, t.billable_units, t.margin_floor_bps)).toBe(t.expect_min_rate_minor);
      expect(clearsMarginFloor(t.rate_minor, t.cost_minor, t.billable_units, t.margin_floor_bps)).toBe(t.expect_pass);
    }
  });
});

describe('V7 cash trough / funding gap (§V7 R-T113)', () => {
  it('matches every reference funding gap', () => {
    for (const t of fx.cash) {
      expect(
        fundingGapMinor({
          openingMinor: t.opening_minor, reserveMinor: t.reserve_minor, weeklyCostMinor: t.weekly_cost_minor,
          weeklyReceiptMinor: t.weekly_receipt_minor, firstReceiptWeek: t.first_receipt_week, weeks: t.weeks, clearedExtraMinor: t.cleared_extra_minor,
        }),
      ).toBe(t.expected_gap_minor);
    }
  });
});

describe('V7 commercial gate status', () => {
  it('accepts the reference approved gate', () => {
    expect(validateCommercialGate(fx.gate).state).toBe('APPROVED');
  });

  it('rejects an approved gate missing evidence, with an extra field, or a hold with no reason', () => {
    expect(() => validateCommercialGate({ ...fx.gate, approval_evidence_ref: null })).toThrow();
    expect(() => validateCommercialGate({ ...fx.gate, private_balance_minor: 123 })).toThrow();
    // A hold must carry at least one reason code (the approved fixture carries none).
    expect(() => validateCommercialGate({ ...fx.gate, state: 'HOLD_NEW_COMMITMENTS' })).toThrow();
  });

  it('accepts a hold that records a reason code', () => {
    const { approval_evidence_ref, approved_at, ...rest } = fx.gate as Record<string, unknown>;
    void approval_evidence_ref;
    void approved_at;
    const hold = validateCommercialGate({ ...rest, state: 'HOLD_NEW_COMMITMENTS', reason_codes: ['CASH', 'RESERVATION'] });
    expect(hold.reason_codes).toEqual(['CASH', 'RESERVATION']);
  });
});
