import { describe, expect, it } from 'vitest';
import { flagProhibitedCriteria, hasProhibitedFlags } from '../src/index';
import type { CriterionText } from '../src/index';

describe('advisory prohibited-criteria screen', () => {
  it('passes a clean, job-related rubric', () => {
    const criteria: CriterionText[] = [
      { criterion_id: 'C1', text: 'Evidence of leading HV grid connection project delivery to time and budget.' },
      { criterion_id: 'C2', text: 'Holds the required role-specific safety authorisation or an approved equivalent.' },
      { criterion_id: 'C3', text: 'Clear written communication with clients, shown in the application responses.' },
    ];
    expect(flagProhibitedCriteria(criteria)).toEqual([]);
    expect(hasProhibitedFlags(criteria)).toBe(false);
  });

  it('flags prohibited factors by category for a human to review', () => {
    const criteria: CriterionText[] = [
      { criterion_id: 'AGE', text: 'Prefer a recent graduate, ideally under 30 years old.' },
      { criterion_id: 'GAP', text: 'No gap in employment over the last ten years.' },
      { criterion_id: 'SAL', text: 'Current salary must be provided to proceed.' },
      { criterion_id: 'FIT', text: 'Must be a strong culture fit and similar to our team.' },
      { criterion_id: 'SCHOOL', text: 'Degree from a Russell Group university preferred.' },
    ];
    const flags = flagProhibitedCriteria(criteria);
    const byId = new Map(flags.map((f) => [f.criterion_id, f.category]));
    expect(byId.get('AGE')).toBe('AGE');
    expect(byId.get('GAP')).toBe('EMPLOYMENT_GAP');
    expect(byId.get('SAL')).toBe('SALARY_HISTORY');
    expect(byId.get('FIT')).toBe('PERSONAL_SIMILARITY');
    expect(byId.get('SCHOOL')).toBe('SCHOOL_PRESTIGE');
    expect(hasProhibitedFlags(criteria)).toBe(true);
  });

  it('flags nationality wording even though right-to-work is lawful elsewhere', () => {
    const flags = flagProhibitedCriteria([{ criterion_id: 'NAT', text: 'Candidate nationality must be British.' }]);
    expect(flags[0]?.category).toBe('NATIONALITY_OR_RACE');
  });

  it('is advisory only — it returns flags, it never changes or rejects a criterion', () => {
    const input: CriterionText[] = [{ criterion_id: 'X', text: 'age and disability considered' }];
    const before = structuredClone(input);
    flagProhibitedCriteria(input);
    expect(input).toEqual(before);
  });
});
