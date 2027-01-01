import { describe, expect, it } from 'vitest';
import { buildAssessment, ContractError, deriveRecommendation, RECOMMENDATIONS, scoreAssessment, validateBlueprint } from '../src/index';
import type { AssessmentBlueprint, CriterionMark } from '../src/index';

// The spec's illustrative section split: CV 25, application 25, competency 35, behaviour 15.
const BLUEPRINT: AssessmentBlueprint = {
  rubric_version: 'rubric-3',
  blueprint_version: 'blueprint-3',
  sections: [
    { section: 'CV', weight: 25 },
    { section: 'APPLICATION', weight: 25 },
    { section: 'COMPETENCY', weight: 35 },
    { section: 'BEHAVIOUR', weight: 15 },
  ],
  criteria: [
    { criterion_id: 'CV-1', section: 'CV', weight: 15 },
    { criterion_id: 'CV-2', section: 'CV', weight: 10 },
    { criterion_id: 'APP-1', section: 'APPLICATION', weight: 25 },
    { criterion_id: 'COMP-1', section: 'COMPETENCY', weight: 20 },
    { criterion_id: 'COMP-2', section: 'COMPETENCY', weight: 15 },
    { criterion_id: 'BEH-1', section: 'BEHAVIOUR', weight: 15 },
  ],
};

const evidence = [{ revision_id: 'cv_rev_1', locator: 'page:1' }];
const assessed = (band: number): CriterionMark => ({ status: 'ASSESSED', band, source_refs: evidence });
const META = { assessment_id: 'asmt-1', tenant_id: 'jnn', application_id: 'app-1', requisition_id: 'req-1', input_snapshot_hash: 'a'.repeat(64) };
const allIds = BLUEPRINT.criteria.map((c) => c.criterion_id);
const marksWhere = (overrides: Record<string, CriterionMark>): Record<string, CriterionMark> => Object.fromEntries(allIds.map((id) => [id, overrides[id] ?? assessed(4)]));

describe('assessment blueprint', () => {
  it('accepts the four-section blueprint', () => {
    expect(validateBlueprint(BLUEPRINT).criteria).toHaveLength(6);
  });
  it('rejects section weights that do not sum to 100', () => {
    expect(() => validateBlueprint({ ...BLUEPRINT, sections: [{ section: 'CV', weight: 30 }, { section: 'APPLICATION', weight: 25 }, { section: 'COMPETENCY', weight: 35 }, { section: 'BEHAVIOUR', weight: 15 }] })).toThrow(/sum to 100/);
  });
  it('rejects criteria that do not sum to their section weight', () => {
    const criteria = BLUEPRINT.criteria.map((c) => (c.criterion_id === 'CV-2' ? { ...c, weight: 5 } : c));
    expect(() => validateBlueprint({ ...BLUEPRINT, criteria })).toThrow(/must sum to the section weight/);
  });
});

describe('deterministic pipeline', () => {
  it('builds a valid, fully-assessed result and recommends review for interview', () => {
    const result = buildAssessment(BLUEPRINT, { ...META, marks: marksWhere({}) });
    expect(result.review_required).toBe(true);
    expect(result.recommendation).toBe('REVIEW_FOR_INTERVIEW');
    expect(result.test_completion).toBe('COMPLETE');
    expect(result.score_summary).toEqual(scoreAssessment(result.criterion_results));
    expect(result.score_summary.normalised_score_pct).toBe('100.00');
    expect(result.score_summary.coverage_pct).toBe('100.00');
  });

  it('never scores unknown evidence as zero, and asks to clarify', () => {
    const result = buildAssessment(BLUEPRINT, { ...META, marks: marksWhere({ 'COMP-2': { status: 'UNKNOWN' } }) });
    expect(result.recommendation).toBe('CLARIFY_EVIDENCE');
    expect(result.score_summary.assessed_weight).toBe(85);
    expect(result.score_summary.coverage_pct).toBe('85.00');
    // earned excludes the unknown (not a zero); possible_max adds the unassessed weight back.
    expect(result.score_summary.possible_max).toBe('100.00');
  });

  it('flags a reviewed zero band as a concern, not a rejection', () => {
    const result = buildAssessment(BLUEPRINT, { ...META, marks: marksWhere({ 'COMP-1': assessed(0) }) });
    expect(result.recommendation).toBe('REVIEW_CONCERNS');
  });

  it('holds for human review while a mark is pending, and marks the tests incomplete', () => {
    const result = buildAssessment(BLUEPRINT, { ...META, marks: marksWhere({ 'BEH-1': { status: 'PENDING_MARK' } }) });
    expect(result.recommendation).toBe('HUMAN_REVIEW_PENDING');
    expect(result.test_completion).toBe('INCOMPLETE');
  });

  it('routes an outstanding approved equivalent to a manual equivalent assessment', () => {
    const result = buildAssessment(BLUEPRINT, { ...META, marks: marksWhere({ 'COMP-2': { status: 'ALTERNATIVE_PENDING' } }) });
    expect(result.recommendation).toBe('MANUAL_EQUIVALENT_ASSESSMENT');
  });

  it('the recommendation is always an advisory human category, never an admit/reject', () => {
    const cases: Record<string, CriterionMark>[] = [{}, { 'COMP-2': { status: 'UNKNOWN' } }, { 'COMP-1': assessed(0) }, { 'BEH-1': { status: 'PENDING_MARK' } }];
    for (const overrides of cases) {
      const result = buildAssessment(BLUEPRINT, { ...META, marks: marksWhere(overrides) });
      expect(RECOMMENDATIONS).toContain(result.recommendation);
    }
  });

  it('rejects a missing mark and an unknown criterion', () => {
    const partial = Object.fromEntries(allIds.slice(1).map((id) => [id, assessed(4)]));
    expect(() => buildAssessment(BLUEPRINT, { ...META, marks: partial })).toThrow(/needs a mark/);
    expect(() => buildAssessment(BLUEPRINT, { ...META, marks: { ...marksWhere({}), 'GHOST-1': assessed(4) } })).toThrow(/not in the blueprint/);
  });

  it('rejects an assessed mark with no evidence and a band on a non-assessed mark', () => {
    expect(() => buildAssessment(BLUEPRINT, { ...META, marks: marksWhere({ 'CV-1': { status: 'ASSESSED', band: 3, source_refs: [] } }) })).toThrow(/evidence/);
    expect(() => buildAssessment(BLUEPRINT, { ...META, marks: marksWhere({ 'CV-1': { status: 'UNKNOWN', band: 0 } }) })).toThrow(/only an assessed criterion/);
  });

  it('deriveRecommendation is a pure function of status and completion', () => {
    expect(deriveRecommendation([], 'COMPLETE')).toBe('REVIEW_FOR_INTERVIEW');
    expect(deriveRecommendation([], 'INCOMPLETE')).toBe('HUMAN_REVIEW_PENDING');
  });

  it('a bad snapshot hash is caught by the final contract check', () => {
    expect(() => buildAssessment(BLUEPRINT, { ...META, input_snapshot_hash: 'not-hex', marks: marksWhere({}) })).toThrow(ContractError);
  });
});
