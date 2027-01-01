import { array, fail, ID_LEADING_ALNUM, int, object, oneOf, onlyKeys, requireKeys, SHA256_HEX, str } from './validate';

/**
 * JNN role-specific composite assessment (JNN Requirements v3). A strict, evidence-bound data
 * contract — NOT a hiring decision. `review_required` is always true and there is deliberately no
 * automatic outcome field: a person reviews every assessment. The arithmetic is deterministic and
 * is recomputed here, so a result whose summary does not match its criteria is rejected.
 */
export type CriterionSection = 'CV' | 'APPLICATION' | 'COMPETENCY' | 'BEHAVIOUR';
export const CRITERION_SECTIONS: readonly CriterionSection[] = ['CV', 'APPLICATION', 'COMPETENCY', 'BEHAVIOUR'];

export type CriterionStatus = 'ASSESSED' | 'UNKNOWN' | 'NEEDS_VERIFICATION' | 'PENDING_MARK' | 'ALTERNATIVE_PENDING';
export const CRITERION_STATUSES: readonly CriterionStatus[] = ['ASSESSED', 'UNKNOWN', 'NEEDS_VERIFICATION', 'PENDING_MARK', 'ALTERNATIVE_PENDING'];

export type TestCompletion = 'COMPLETE' | 'INCOMPLETE' | 'APPROVED_EQUIVALENT' | 'REVIEWED_EXCEPTION';
export const TEST_COMPLETIONS: readonly TestCompletion[] = ['COMPLETE', 'INCOMPLETE', 'APPROVED_EQUIVALENT', 'REVIEWED_EXCEPTION'];

export type Recommendation = 'REVIEW_FOR_INTERVIEW' | 'CLARIFY_EVIDENCE' | 'MANUAL_EQUIVALENT_ASSESSMENT' | 'REVIEW_CONCERNS' | 'HUMAN_REVIEW_PENDING';
export const RECOMMENDATIONS: readonly Recommendation[] = ['REVIEW_FOR_INTERVIEW', 'CLARIFY_EVIDENCE', 'MANUAL_EQUIVALENT_ASSESSMENT', 'REVIEW_CONCERNS', 'HUMAN_REVIEW_PENDING'];

export interface SourceRef {
  revision_id: string;
  locator: string;
}

export interface CriterionResult {
  criterion_id: string;
  section: CriterionSection;
  weight: number;
  status: CriterionStatus;
  band: number | null;
  source_refs: SourceRef[];
}

export interface ScoreSummary {
  earned_points: string;
  assessed_weight: number;
  coverage_pct: string;
  normalised_score_pct: string | null;
  possible_min: string;
  possible_max: string;
}

export interface AssessmentResult {
  schema_version: 1;
  assessment_id: string;
  tenant_id: string;
  application_id: string;
  requisition_id: string;
  rubric_version: string;
  blueprint_version: string;
  input_snapshot_hash: string;
  criterion_results: CriterionResult[];
  test_completion: TestCompletion;
  score_summary: ScoreSummary;
  review_required: true;
  recommendation: Recommendation;
}

// Integer "hundredths" arithmetic so the 2-decimal money-style strings are exact, matching the
// reference validator's Decimal(ROUND_HALF_UP) without any floating-point drift.
function fmtHundredths(h: number): string {
  const whole = Math.floor(h / 100);
  const cents = h % 100;
  return `${whole}.${String(cents).padStart(2, '0')}`;
}
function roundHalfUp(numer: number, denom: number): number {
  // numer and denom are positive here.
  return Math.floor((numer * 2 + denom) / (denom * 2));
}

/**
 * The deterministic score. Earned points are `sum(weight * band / 4)` over assessed criteria;
 * coverage is the assessed weight; the normalised percentage is earned/coverage*100. Unknown
 * criteria score nothing (they are not zero — they are simply not counted), and the possible range
 * spans from the earned points to earned plus all the not-yet-assessed weight.
 */
export function scoreAssessment(rows: CriterionResult[]): ScoreSummary {
  if (new Set(rows.map((r) => r.criterion_id)).size !== rows.length) fail('criterion_results', 'criterion ids must be unique');
  if (rows.reduce((a, r) => a + r.weight, 0) !== 100) fail('criterion_results', 'criterion weights must sum to 100');
  for (const r of rows) {
    if (r.status === 'ASSESSED') {
      if (r.band === null) fail(r.criterion_id, 'an assessed criterion needs a band');
      if (r.source_refs.length === 0) fail(r.criterion_id, 'an assessed criterion needs at least one piece of evidence');
    } else if (r.band !== null) {
      fail(r.criterion_id, 'a criterion that is not assessed must have no band (unknown is not zero)');
    }
  }
  const assessed = rows.filter((r) => r.status === 'ASSESSED');
  const w = assessed.reduce((a, r) => a + r.weight, 0);
  const earnedHundredths = assessed.reduce((a, r) => a + r.weight * (r.band as number) * 25, 0);
  return {
    earned_points: fmtHundredths(earnedHundredths),
    assessed_weight: w,
    coverage_pct: fmtHundredths(w * 100),
    normalised_score_pct: w === 0 ? null : fmtHundredths(roundHalfUp(earnedHundredths * 100, w)),
    possible_min: fmtHundredths(earnedHundredths),
    possible_max: fmtHundredths(earnedHundredths + (100 - w) * 100),
  };
}

const ID = { min: 1, max: 128, pattern: ID_LEADING_ALNUM } as const;
const POINTS = /^[0-9]+\.[0-9]{2}$/;

function validateCriterion(input: unknown, path: string): CriterionResult {
  const o = object(input, path);
  onlyKeys(o, ['criterion_id', 'section', 'weight', 'status', 'band', 'source_refs'], path);
  requireKeys(o, ['criterion_id', 'section', 'weight', 'status', 'band', 'source_refs'], path);
  const status = oneOf(o.status, CRITERION_STATUSES, `${path}.status`);
  const refs = array(o.source_refs, `${path}.source_refs`, { max: 20 });
  let band: number | null;
  if (status === 'ASSESSED') {
    band = int(o.band, `${path}.band`, { min: 0, max: 4 });
    if (refs.length < 1) fail(`${path}.source_refs`, 'an assessed criterion needs at least one piece of evidence');
  } else {
    if (o.band !== null) fail(`${path}.band`, 'must be null unless the criterion is assessed');
    band = null;
  }
  return {
    criterion_id: str(o.criterion_id, `${path}.criterion_id`, ID),
    section: oneOf(o.section, CRITERION_SECTIONS, `${path}.section`),
    weight: int(o.weight, `${path}.weight`, { min: 1, max: 100 }),
    status,
    band,
    source_refs: refs.map((r, i) => {
      const ro = object(r, `${path}.source_refs[${i}]`);
      onlyKeys(ro, ['revision_id', 'locator'], `${path}.source_refs[${i}]`);
      requireKeys(ro, ['revision_id', 'locator'], `${path}.source_refs[${i}]`);
      return {
        revision_id: str(ro.revision_id, `${path}.source_refs[${i}].revision_id`, ID),
        locator: str(ro.locator, `${path}.source_refs[${i}].locator`, { min: 1, max: 256 }),
      };
    }),
  };
}

function validateScoreSummary(input: unknown, path: string): ScoreSummary {
  const o = object(input, path);
  onlyKeys(o, ['earned_points', 'assessed_weight', 'coverage_pct', 'normalised_score_pct', 'possible_min', 'possible_max'], path);
  requireKeys(o, ['earned_points', 'assessed_weight', 'coverage_pct', 'normalised_score_pct', 'possible_min', 'possible_max'], path);
  return {
    earned_points: str(o.earned_points, `${path}.earned_points`, { pattern: POINTS }),
    assessed_weight: int(o.assessed_weight, `${path}.assessed_weight`, { min: 0, max: 100 }),
    coverage_pct: str(o.coverage_pct, `${path}.coverage_pct`, { pattern: POINTS }),
    normalised_score_pct: o.normalised_score_pct === null ? null : str(o.normalised_score_pct, `${path}.normalised_score_pct`, { pattern: POINTS }),
    possible_min: str(o.possible_min, `${path}.possible_min`, { pattern: POINTS }),
    possible_max: str(o.possible_max, `${path}.possible_max`, { pattern: POINTS }),
  };
}

const KEYS: readonly (keyof AssessmentResult)[] = [
  'schema_version',
  'assessment_id',
  'tenant_id',
  'application_id',
  'requisition_id',
  'rubric_version',
  'blueprint_version',
  'input_snapshot_hash',
  'criterion_results',
  'test_completion',
  'score_summary',
  'review_required',
  'recommendation',
];

/**
 * Validate an assessment result against the contract AND against its own arithmetic. There is no
 * automatic hiring decision in the contract; `review_required` must be true.
 */
export function validateAssessmentResult(input: unknown): AssessmentResult {
  const o = object(input, '');
  onlyKeys(o, KEYS as readonly string[], '');
  requireKeys(o, KEYS as readonly string[], '');
  if (o.schema_version !== 1) fail('schema_version', 'must be 1');
  if (o.review_required !== true) fail('review_required', 'must be true (a person reviews every assessment)');
  const criteria = array(o.criterion_results, 'criterion_results', { min: 1, max: 100 }).map((c, i) => validateCriterion(c, `criterion_results[${i}]`));
  const summary = validateScoreSummary(o.score_summary, 'score_summary');
  const computed = scoreAssessment(criteria);
  for (const k of Object.keys(computed) as (keyof ScoreSummary)[]) {
    if (summary[k] !== computed[k]) fail(`score_summary.${k}`, 'does not match the score computed from the criteria');
  }
  return {
    schema_version: 1,
    assessment_id: str(o.assessment_id, 'assessment_id', ID),
    tenant_id: str(o.tenant_id, 'tenant_id', ID),
    application_id: str(o.application_id, 'application_id', ID),
    requisition_id: str(o.requisition_id, 'requisition_id', ID),
    rubric_version: str(o.rubric_version, 'rubric_version', ID),
    blueprint_version: str(o.blueprint_version, 'blueprint_version', ID),
    input_snapshot_hash: str(o.input_snapshot_hash, 'input_snapshot_hash', { pattern: SHA256_HEX }),
    criterion_results: criteria,
    test_completion: oneOf(o.test_completion, TEST_COMPLETIONS, 'test_completion'),
    score_summary: summary,
    review_required: true,
    recommendation: oneOf(o.recommendation, RECOMMENDATIONS, 'recommendation'),
  };
}
