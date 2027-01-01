import { describe, expect, it } from 'vitest';
import { ContractError, scoreAssessment, validateAssessmentResult } from '../src/index';
import type { CriterionResult } from '../src/index';
import vectors from './fixtures/jnn_assessment_vectors.json';

describe('assessment scoring and contract', () => {
  it('reproduces the summary of every deterministic vector, and always requires review', () => {
    for (const v of vectors) {
      expect(scoreAssessment(v.criterion_results as CriterionResult[])).toEqual(v.score_summary);
      expect(v.review_required).toBe(true);
    }
  });

  it('validates every vector against the full contract (including its own arithmetic)', () => {
    for (const v of vectors) expect(validateAssessmentResult(v).recommendation).toBe(v.recommendation);
  });

  const vec = (i: number) => structuredClone(vectors[i]) as Record<string, unknown>;

  it('rejects criterion weights that do not sum to 100', () => {
    const v = vec(0);
    const first = (v.criterion_results as { weight: number }[])[0];
    expect(first).toBeDefined();
    if (first) first.weight += 1;
    expect(() => scoreAssessment(v.criterion_results as CriterionResult[])).toThrow(/sum to 100/);
    expect(() => validateAssessmentResult(v)).toThrow(ContractError);
  });

  it('rejects an unknown criterion that was scored zero rather than left blank', () => {
    const v = vec(1);
    const rows = v.criterion_results as { status: string; band: number | null }[];
    const unknown = rows.find((r) => r.status !== 'ASSESSED');
    expect(unknown).toBeDefined();
    if (unknown) unknown.band = 0;
    expect(() => validateAssessmentResult(v)).toThrow(/band/);
  });

  it('rejects an assessed criterion with no evidence', () => {
    const v = vec(0);
    const rows = v.criterion_results as { status: string; source_refs: unknown[] }[];
    const assessed = rows.find((r) => r.status === 'ASSESSED');
    if (assessed) assessed.source_refs = [];
    expect(() => validateAssessmentResult(v)).toThrow(/evidence/);
  });

  it('rejects an automatic hiring decision slipped into the result', () => {
    expect(() => validateAssessmentResult({ ...vec(0), automatic_hiring_decision: 'REJECT' })).toThrow(/not an allowed field/);
  });

  it('rejects a result that claims no human review is required', () => {
    expect(() => validateAssessmentResult({ ...vec(0), review_required: false })).toThrow(/review_required/);
  });

  it('rejects a summary that does not match the criteria', () => {
    const v = vec(0);
    (v.score_summary as { normalised_score_pct: string }).normalised_score_pct = '99.99';
    expect(() => validateAssessmentResult(v)).toThrow(/does not match/);
  });
});
