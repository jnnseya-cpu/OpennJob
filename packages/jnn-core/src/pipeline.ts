import {
  type AssessmentResult,
  type CriterionResult,
  type CriterionStatus,
  type Recommendation,
  scoreAssessment,
  type SourceRef,
  type TestCompletion,
  validateAssessmentResult,
} from './assessment';
import { type AssessmentBlueprint, validateBlueprint } from './blueprint';
import { fail } from './validate';

/**
 * The deterministic assessment pipeline (JNN Requirements v3, §14.3–§14.5, R41/R42). It turns a set
 * of per-criterion marks — proposed by review agents, confirmed by a human marker — into a valid
 * assessment result against a locked blueprint. It is pure: no provider, no model call, no storage.
 *
 * It does NOT decide anything about a person. `review_required` is always true, there is no admit or
 * reject value anywhere, and the recommendation is an advisory routing hint for a human reviewer.
 * Unknown evidence is never scored zero; a genuine zero is a reviewed, objectively-incorrect answer.
 */
export interface CriterionMark {
  status: CriterionStatus;
  /** Required (0–4) only when status is ASSESSED; must be absent or null otherwise. */
  band?: number | null;
  /** Required (non-empty) only when status is ASSESSED. */
  source_refs?: SourceRef[];
}

export interface AssessmentInputs {
  assessment_id: string;
  tenant_id: string;
  application_id: string;
  requisition_id: string;
  /** 64-hex digest of the exact evidence inputs this result was computed from. */
  input_snapshot_hash: string;
  /** One mark per blueprint criterion, keyed by criterion id. */
  marks: Record<string, CriterionMark>;
  /** Optional override; otherwise derived (INCOMPLETE while any mark is pending). */
  test_completion?: TestCompletion;
}

/**
 * An advisory routing hint — never an admit/reject. Precedence, most-blocking first:
 *   ALTERNATIVE_PENDING  → MANUAL_EQUIVALENT_ASSESSMENT (an approved equivalent is outstanding)
 *   pending mark / tests → HUMAN_REVIEW_PENDING          (not yet ready to recommend)
 *   missing evidence     → CLARIFY_EVIDENCE              (unknown / needs verification)
 *   a reviewed zero band → REVIEW_CONCERNS               (objective concern to weigh)
 *   otherwise            → REVIEW_FOR_INTERVIEW          (a human reviews for interview)
 * Every case still goes to a human; this only orders the queue and frames what the reviewer checks.
 */
export function deriveRecommendation(rows: CriterionResult[], testCompletion: TestCompletion): Recommendation {
  const has = (s: CriterionStatus) => rows.some((r) => r.status === s);
  if (has('ALTERNATIVE_PENDING')) return 'MANUAL_EQUIVALENT_ASSESSMENT';
  if (has('PENDING_MARK') || testCompletion === 'INCOMPLETE') return 'HUMAN_REVIEW_PENDING';
  if (has('NEEDS_VERIFICATION') || has('UNKNOWN')) return 'CLARIFY_EVIDENCE';
  if (rows.some((r) => r.status === 'ASSESSED' && r.band === 0)) return 'REVIEW_CONCERNS';
  return 'REVIEW_FOR_INTERVIEW';
}

function deriveTestCompletion(rows: CriterionResult[]): TestCompletion {
  return rows.some((r) => r.status === 'PENDING_MARK' || r.status === 'ALTERNATIVE_PENDING') ? 'INCOMPLETE' : 'COMPLETE';
}

/**
 * Assemble a complete, valid assessment result from a locked blueprint and a mark per criterion.
 * Throws if a criterion has no mark, or a mark names a criterion the blueprint does not have. The
 * finished result is validated against the contract and its own recomputed score before it is
 * returned, so this function can never produce an invalid or mis-scored result.
 */
export function buildAssessment(blueprint: AssessmentBlueprint, inputs: AssessmentInputs): AssessmentResult {
  const bp = validateBlueprint(blueprint);

  const markIds = Object.keys(inputs.marks);
  for (const id of markIds) if (!bp.criteria.some((c) => c.criterion_id === id)) fail(`marks.${id}`, 'names a criterion that is not in the blueprint');

  const rows: CriterionResult[] = bp.criteria.map((c) => {
    const mark = inputs.marks[c.criterion_id];
    if (!mark) fail(`marks.${c.criterion_id}`, 'every blueprint criterion needs a mark');
    if (mark.status === 'ASSESSED') {
      if (typeof mark.band !== 'number') fail(`marks.${c.criterion_id}.band`, 'an assessed criterion needs a band (0–4)');
      const refs = mark.source_refs ?? [];
      if (refs.length === 0) fail(`marks.${c.criterion_id}.source_refs`, 'an assessed criterion needs at least one piece of evidence');
      return { criterion_id: c.criterion_id, section: c.section, weight: c.weight, status: 'ASSESSED', band: mark.band, source_refs: refs };
    }
    if (mark.band !== undefined && mark.band !== null) fail(`marks.${c.criterion_id}.band`, 'only an assessed criterion may carry a band (unknown is not zero)');
    return { criterion_id: c.criterion_id, section: c.section, weight: c.weight, status: mark.status, band: null, source_refs: mark.source_refs ?? [] };
  });

  const testCompletion = inputs.test_completion ?? deriveTestCompletion(rows);

  const result: AssessmentResult = {
    schema_version: 1,
    assessment_id: inputs.assessment_id,
    tenant_id: inputs.tenant_id,
    application_id: inputs.application_id,
    requisition_id: inputs.requisition_id,
    rubric_version: bp.rubric_version,
    blueprint_version: bp.blueprint_version,
    input_snapshot_hash: inputs.input_snapshot_hash,
    criterion_results: rows,
    test_completion: testCompletion,
    score_summary: scoreAssessment(rows),
    review_required: true,
    recommendation: deriveRecommendation(rows, testCompletion),
  };

  // Self-check: the finished result must satisfy the contract and its own arithmetic.
  return validateAssessmentResult(result);
}
