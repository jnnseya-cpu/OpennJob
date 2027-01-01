import { describe, expect, it } from 'vitest';
import { validatePayPublication } from '../src/pay-publication';

const base = {
  job_ref: 'J1', revision_ref: 'P1', route: 'PERMANENT',
  worker_gross: { currency: 'GBP', unit: 'ANNUAL', basis: 'SALARY', min_minor: 4500000, max_minor: 6000000 },
  benefit_basis: 'STATUTORY_ONLY',
  benefits: [{ name: 'Workplace pension', kind: 'STATUTORY', wording: 'Subject to statutory eligibility', catalogue_revision_ref: 'B1' }],
  pay_frequency: 'MONTHLY', pay_hours_note: 'Full time 37.5h weekly', expires_at: '2027-01-05T09:00:00Z', approval_ref: 'A1',
};

describe('V7 approved public pay publication (§V7 R-T104/R-T107)', () => {
  it('accepts an approved permanent salary publication', () => {
    expect(validatePayPublication(base).route).toBe('PERMANENT');
  });

  it('rejects the reference invalid publications', () => {
    expect(() => validatePayPublication({ ...base, worker_gross: null })).toThrow();
    expect(() => validatePayPublication({ ...base, benefits: [] })).toThrow();
    expect(() => validatePayPublication({ ...base, worker_gross: { ...base.worker_gross, min_minor: 6100000 } })).toThrow(); // min>max
    expect(() => validatePayPublication({ ...base, route: 'UMBRELLA' })).toThrow(); // umbrella needs funding + illustration
    expect(() => validatePayPublication({ ...base, worker_gross: { ...base.worker_gross, basis: 'ASSIGNMENT_FUNDING' } })).toThrow();
    expect(() => validatePayPublication({ ...base, private_margin: 1200 })).toThrow(); // unknown field
  });

  it('accepts an umbrella publication with assignment funding shown separately from an illustrative gross', () => {
    const u = validatePayPublication({
      ...base, route: 'UMBRELLA',
      worker_gross: { currency: 'GBP', unit: 'DAY', basis: 'GROSS_WAGE', min_minor: 20000, max_minor: 23000 },
      assignment_funding: { currency: 'GBP', unit: 'DAY', basis: 'ASSIGNMENT_FUNDING', min_minor: 27000, max_minor: 30000 },
      gross_illustration_note: 'Illustrative approved employer gross for specified paid hours; not net pay.',
    });
    expect(u.assignment_funding?.basis).toBe('ASSIGNMENT_FUNDING');
    expect(u.gross_illustration_note).toBeTruthy();
  });

  it('forbids assignment funding on a non-umbrella route', () => {
    expect(() => validatePayPublication({ ...base, assignment_funding: { currency: 'GBP', unit: 'ANNUAL', basis: 'ASSIGNMENT_FUNDING', min_minor: 1, max_minor: 2 } })).toThrow();
  });

  it('requires an enhanced benefit when the basis is enhanced, and only statutory when statutory-only', () => {
    expect(() => validatePayPublication({ ...base, benefit_basis: 'STATUTORY_AND_ACTUAL_ENHANCED' })).toThrow(); // no enhanced benefit listed
    const enhanced = validatePayPublication({
      ...base, benefit_basis: 'STATUTORY_AND_ACTUAL_ENHANCED',
      benefits: [{ name: 'Private medical', kind: 'CONTRACTUAL_ENHANCED', wording: 'From day one', catalogue_revision_ref: 'B2' }],
    });
    expect(enhanced.benefit_basis).toBe('STATUTORY_AND_ACTUAL_ENHANCED');
  });
});
