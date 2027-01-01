import { scoreAssessment, type CriterionResult, type CriterionStatus, type ScoreSummary, type SourceRef, type TestCompletion, type Recommendation, CRITERION_STATUSES, TEST_COMPLETIONS, RECOMMENDATIONS } from './assessment';
import { array, fail, ID_LEADING_ALNUM, int, object, oneOf, onlyKeys, requireKeys, SHA256_HEX, str } from './validate';

/**
 * JNN five-domain role assessment, schema v2 (JNN Requirements v5, §16.4). Every approved
 * requisition — temporary or permanent — is scored over five explicit job-relevant evidence
 * domains. The scoring arithmetic is identical to v1 (weight × band / 4, coverage, normalised, and
 * the min/max possible range); v2 adds the TECHNICAL domain, requires all five sections present,
 * and carries the role-responsibility version plus separate integrity and local-clearance status
 * that are reported ALONGSIDE the score and never folded into it. There is still no automatic
 * outcome: `review_required` is always true and a person reviews every assessment.
 *
 * v1 four-domain results are kept for regression/history only and are never recomputed in v2.
 */
export type CriterionSectionV2 = 'CV' | 'APPLICATION' | 'COMPETENCY' | 'BEHAVIOUR' | 'TECHNICAL';
export const CRITERION_SECTIONS_V2: readonly CriterionSectionV2[] = ['CV', 'APPLICATION', 'COMPETENCY', 'BEHAVIOUR', 'TECHNICAL'];

export type IntegrityStatus = 'PROTOCOL_COMPLETE_REVIEWED' | 'APPROVED_EQUIVALENT_REVIEWED' | 'CHECK_PENDING' | 'REVIEW_REQUIRED' | 'NOT_VERIFIED_WITH_REASON';
export const INTEGRITY_STATUSES: readonly IntegrityStatus[] = ['PROTOCOL_COMPLETE_REVIEWED', 'APPROVED_EQUIVALENT_REVIEWED', 'CHECK_PENDING', 'REVIEW_REQUIRED', 'NOT_VERIFIED_WITH_REASON'];

export type AssessmentLocalStatus = 'PENDING_REVIEW' | 'VERIFIED_IN_RADIUS' | 'VERIFIED_OUTSIDE_RADIUS' | 'LEGAL_ADJUSTMENT_APPROVED' | 'RELOCATION_PENDING';
export const ASSESSMENT_LOCAL_STATUSES: readonly AssessmentLocalStatus[] = ['PENDING_REVIEW', 'VERIFIED_IN_RADIUS', 'VERIFIED_OUTSIDE_RADIUS', 'LEGAL_ADJUSTMENT_APPROVED', 'RELOCATION_PENDING'];

export interface CriterionResultV2 {
  criterion_id: string;
  section: CriterionSectionV2;
  weight: number;
  status: CriterionStatus;
  band: number | null;
  source_refs: SourceRef[];
}

export interface AssessmentResultV2 {
  schema_version: 2;
  assessment_id: string;
  tenant_id: string;
  application_id: string;
  requisition_id: string;
  rubric_version: string;
  blueprint_version: string;
  input_snapshot_hash: string;
  criterion_results: CriterionResultV2[];
  test_completion: TestCompletion;
  score_summary: ScoreSummary;
  review_required: true;
  recommendation: Recommendation;
  role_responsibility_version: string;
  integrity_status: IntegrityStatus;
  local_clearance_status: AssessmentLocalStatus;
}

const ID = { min: 1, max: 128, pattern: ID_LEADING_ALNUM } as const;
const ID80 = { min: 1, max: 80, pattern: /^[A-Za-z0-9_-]{1,80}$/ } as const;
const POINTS = /^[0-9]+\.[0-9]{2}$/;

function validateCriterionV2(input: unknown, path: string): CriterionResultV2 {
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
    section: oneOf(o.section, CRITERION_SECTIONS_V2, `${path}.section`),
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

const KEYS: readonly (keyof AssessmentResultV2)[] = [
  'schema_version', 'assessment_id', 'tenant_id', 'application_id', 'requisition_id', 'rubric_version',
  'blueprint_version', 'input_snapshot_hash', 'criterion_results', 'test_completion', 'score_summary',
  'review_required', 'recommendation', 'role_responsibility_version', 'integrity_status', 'local_clearance_status',
];

/**
 * Validate a five-domain assessment result against the v2 contract AND its own arithmetic. All five
 * sections must be present; the score is recomputed and must match. There is no automatic hiring
 * decision — `review_required` must be true, and the integrity and local-clearance statuses are
 * carried separately, never merged into the merit score.
 */
export function validateAssessmentResultV2(input: unknown): AssessmentResultV2 {
  const o = object(input, '');
  onlyKeys(o, KEYS as readonly string[], '');
  requireKeys(o, KEYS as readonly string[], '');
  if (o.schema_version !== 2) fail('schema_version', 'must be 2');
  if (o.review_required !== true) fail('review_required', 'must be true (a person reviews every assessment)');
  const criteria = array(o.criterion_results, 'criterion_results', { min: 5, max: 100 }).map((c, i) => validateCriterionV2(c, `criterion_results[${i}]`));
  for (const section of CRITERION_SECTIONS_V2) {
    if (!criteria.some((c) => c.section === section)) fail('criterion_results', `every v2 assessment must include a ${section} criterion`);
  }
  const summary = validateScoreSummary(o.score_summary, 'score_summary');
  // Reuse the proven v1 engine: scoring is section-agnostic (weights sum 100).
  const computed = scoreAssessment(criteria as unknown as CriterionResult[]);
  for (const k of Object.keys(computed) as (keyof ScoreSummary)[]) {
    if (summary[k] !== computed[k]) fail(`score_summary.${k}`, 'does not match the score computed from the criteria');
  }
  return {
    schema_version: 2,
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
    role_responsibility_version: str(o.role_responsibility_version, 'role_responsibility_version', ID80),
    integrity_status: oneOf(o.integrity_status, INTEGRITY_STATUSES, 'integrity_status'),
    local_clearance_status: oneOf(o.local_clearance_status, ASSESSMENT_LOCAL_STATUSES, 'local_clearance_status'),
  };
}

/** Score five marks directly (the same deterministic engine), for building a v2 result server-side. */
export function scoreAssessmentV2(rows: CriterionResultV2[]): ScoreSummary {
  for (const section of CRITERION_SECTIONS_V2) {
    if (!rows.some((r) => r.section === section)) fail('criterion_results', `every v2 assessment must include a ${section} criterion`);
  }
  return scoreAssessment(rows as unknown as CriterionResult[]);
}
