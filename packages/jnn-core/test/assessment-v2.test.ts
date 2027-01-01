import { describe, expect, it } from 'vitest';
import { ContractError, scoreAssessmentV2, validateAssessmentResultV2 } from '../src/index';
import type { CriterionResultV2 } from '../src/index';
import vectors from './fixtures/jnn_assessment_vectors_v2.json';

describe('five-domain assessment v2 (§16.4)', () => {
  it('validates every gold vector and recomputes its score exactly', () => {
    for (const v of vectors) {
      const result = validateAssessmentResultV2(v);
      expect(result.schema_version).toBe(2);
      expect(result.score_summary).toEqual((v as { score_summary: unknown }).score_summary);
    }
  });

  it('matches the §16.4 worked example: bands [3,4,3,2,4] → 82.50', () => {
    expect(vectors[0]!.score_summary).toMatchObject({ earned_points: '82.50', assessed_weight: 100, coverage_pct: '100.00', normalised_score_pct: '82.50', possible_min: '82.50', possible_max: '82.50' });
  });

  it('technical missing is INCOMPLETE with an advisory normalised and a possible range', () => {
    expect(vectors[1]!.score_summary).toMatchObject({ earned_points: '57.50', assessed_weight: 75, normalised_score_pct: '76.67', possible_min: '57.50', possible_max: '82.50' });
    expect(vectors[1]!.test_completion).toBe('INCOMPLETE');
  });

  it('technical genuine zero is present evidence, not missing: coverage 100, normalised 57.50', () => {
    expect(vectors[2]!.score_summary).toMatchObject({ coverage_pct: '100.00', normalised_score_pct: '57.50', possible_max: '57.50' });
  });

  it('all unknown: null normalised, zero coverage, full possible range', () => {
    expect(vectors[3]!.score_summary).toMatchObject({ earned_points: '0.00', assessed_weight: 0, normalised_score_pct: null, possible_min: '0.00', possible_max: '100.00' });
  });

  it('requires all five sections to be present', () => {
    const rows: CriterionResultV2[] = [
      { criterion_id: 'a', section: 'CV', weight: 25, status: 'ASSESSED', band: 3, source_refs: [{ revision_id: 'r', locator: 'l' }] },
      { criterion_id: 'b', section: 'APPLICATION', weight: 25, status: 'ASSESSED', band: 3, source_refs: [{ revision_id: 'r', locator: 'l' }] },
      { criterion_id: 'c', section: 'COMPETENCY', weight: 25, status: 'ASSESSED', band: 3, source_refs: [{ revision_id: 'r', locator: 'l' }] },
      { criterion_id: 'd', section: 'BEHAVIOUR', weight: 25, status: 'ASSESSED', band: 3, source_refs: [{ revision_id: 'r', locator: 'l' }] },
    ];
    expect(() => scoreAssessmentV2(rows)).toThrow(/TECHNICAL/);
  });

  it('rejects a v1 (four-domain, schema_version 1) result', () => {
    expect(() => validateAssessmentResultV2({ ...vectors[0], schema_version: 1 })).toThrow(ContractError);
  });

  it('rejects a summary that does not match the criteria', () => {
    const bad = { ...vectors[0], score_summary: { ...vectors[0]!.score_summary, earned_points: '99.00' } };
    expect(() => validateAssessmentResultV2(bad)).toThrow(/does not match/);
  });
});
