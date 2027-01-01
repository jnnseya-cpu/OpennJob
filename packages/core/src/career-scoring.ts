import {
  PRIORITY_MODEL_VERSION,
  PRIORITY_WEIGHTS,
} from './career-types';
import type {
  ComponentState,
  OpportunityQualification,
  PriorityComponentKey,
  QualificationBlocker,
  QualificationComponent,
  QualificationRecommendation,
} from './career-types';

/**
 * JH-06 — the campaign **priority score** (0–100): a deterministic, advisory, candidate-planning
 * score, entirely separate from the existing CV-to-vacancy match score and the auto-apply policy.
 * It never changes eligibility, the 80% rule, the adaptive bar or any submission decision, and it
 * is never a probability of being hired. An LLM may only map evidence to components (supplying the
 * 0..1 fractions here); the arithmetic and routing below are fixed and versioned.
 *
 * Only *assessed* components count towards the score; unknown stays unknown (it lowers coverage,
 * never the score unfairly). No sensitive trait (name, nationality, age, sex, disability, religion,
 * employment gaps) is an input — the caller must never pass one as a component.
 */

const ORDER: PriorityComponentKey[] = ['match', 'target_track', 'technical_evidence', 'seniority', 'geography', 'compensation', 'freshness'];

export interface ComponentAssessment {
  state?: ComponentState;
  /** 0..1 fraction of the weight earned; required (and only meaningful) when state is 'assessed'. */
  value?: number;
  evidenceClaimIds?: string[];
  sourceRefs?: string[];
  reason?: string;
}

export interface QualifyInput {
  opportunityId: string;
  jobRevisionHash: string;
  evidenceRevisionId: string;
  originalMatch: { score: number; eligible: boolean; unmetEssential: string[] };
  /** Per-component assessments. Omitted components are 'unknown'. 'match' defaults from originalMatch. */
  components?: Partial<Record<PriorityComponentKey, ComponentAssessment>>;
  /** Extra blockers the caller derived (e.g. a suspicious-advert flag). */
  blockers?: QualificationBlocker[];
  /** An explicit, candidate-set hard-constraint contradiction (e.g. location they ruled out). */
  hardConstraintContradiction?: { reason: string; candidateAction?: string };
}

const clamp01 = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n);

export function qualifyOpportunity(input: QualifyInput): OpportunityQualification {
  const provided = input.components ?? {};
  const components: QualificationComponent[] = ORDER.map((key) => {
    const weight = PRIORITY_WEIGHTS[key];
    const given = provided[key];
    // The match component defaults to the existing match score when not explicitly supplied.
    if (key === 'match' && !given) {
      return {
        key,
        weight,
        state: 'assessed' as const,
        value: clamp01(input.originalMatch.score / 100),
        evidenceClaimIds: [],
        sourceRefs: [],
        reason: `Existing CV-to-vacancy match ${input.originalMatch.score}%.`,
      };
    }
    const state: ComponentState = given?.state ?? 'unknown';
    const base = {
      key,
      weight,
      evidenceClaimIds: given?.evidenceClaimIds ?? [],
      sourceRefs: given?.sourceRefs ?? [],
      reason: given?.reason ?? (state === 'unknown' ? 'Not enough confirmed information to assess.' : ''),
    };
    if (state === 'assessed') return { ...base, state, value: clamp01(given?.value ?? 0) };
    return { ...base, state };
  });

  let assessedWeight = 0;
  let earnedWeight = 0;
  for (const c of components) {
    if (c.state === 'assessed') {
      assessedWeight += c.weight;
      earnedWeight += c.weight * (c.value ?? 0);
    }
  }
  const priorityScore = assessedWeight > 0 ? Math.round((100 * earnedWeight) / assessedWeight) : null;
  const coverage = assessedWeight / 100;

  const blockers: QualificationBlocker[] = [...(input.blockers ?? [])];
  if (input.hardConstraintContradiction) {
    blockers.unshift({ code: 'hard_constraint', reason: input.hardConstraintContradiction.reason, candidateAction: input.hardConstraintContradiction.candidateAction });
  }
  const eligibilityUnresolved = input.originalMatch.eligible === false || input.originalMatch.unmetEssential.length > 0;
  if (eligibilityUnresolved) {
    blockers.push({
      code: 'eligibility',
      reason: input.originalMatch.unmetEssential.length ? `Essential requirement(s) not yet evidenced: ${input.originalMatch.unmetEssential.join(', ')}.` : 'The existing match marks this as not eligible.',
      candidateAction: 'Add the missing evidence or credential, or choose an alternative.',
    });
  }

  const recommendation = decideRecommendation({ hardConstraint: Boolean(input.hardConstraintContradiction), eligibilityUnresolved, coverage, priorityScore });

  return {
    opportunityId: input.opportunityId,
    jobRevisionHash: input.jobRevisionHash,
    evidenceRevisionId: input.evidenceRevisionId,
    modelVersion: PRIORITY_MODEL_VERSION,
    originalMatch: input.originalMatch,
    priorityScore,
    coverage,
    components,
    blockers,
    recommendation,
  };
}

function decideRecommendation(x: { hardConstraint: boolean; eligibilityUnresolved: boolean; coverage: number; priorityScore: number | null }): QualificationRecommendation {
  if (x.hardConstraint) return 'blocked_by_preference';
  if (x.eligibilityUnresolved) return 'needs_evidence';
  if (x.coverage < 0.75 || x.priorityScore === null) return 'review';
  if (x.priorityScore >= 80) return 'pursue';
  if (x.priorityScore >= 70) return 'strategic_review';
  return 'lower_priority';
}
