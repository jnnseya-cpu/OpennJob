import { fail } from './validate';

/**
 * The application lifecycle (JNN Requirements v3, §14.3). A guarded state machine that encodes the
 * safety rules as structure:
 *   - a human interview is never scheduled except from an explicit HUMAN_INTERVIEW_APPROVED, so a
 *     documented human decision always precedes an interview invitation;
 *   - an adverse platform outcome (non-progression, employer block) needs a recorded human decision
 *     — there is no automated rejection, threshold gate or silent expiry into rejection;
 *   - a candidate may withdraw, and a posting may close, from any live stage, with neutral handling.
 *
 * Pure logic: no storage, no side effects. It validates a proposed move; it does not perform one.
 */
export type ApplicationStage =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'INTAKE_VALIDATION'
  | 'CV_AND_APPLICATION_ASSESSMENT'
  | 'EVIDENCE_CLARIFICATION'
  | 'ASSESSMENT_PLAN_ASSIGNED'
  | 'TESTS_INVITED'
  | 'TESTS_IN_PROGRESS'
  | 'TESTS_SUBMITTED'
  | 'TEST_MARKING_REVIEW'
  | 'PREINTERVIEW_PACKET_READY'
  | 'HUMAN_REVIEW_PENDING'
  | 'HUMAN_INTERVIEW_APPROVED'
  | 'HUMAN_FOLLOWUP'
  | 'HUMAN_NOT_PROGRESSED'
  | 'HUMAN_WAITLIST'
  | 'INTERVIEW_SCHEDULED'
  | 'HUMAN_INTERVIEW_COMPLETED'
  | 'INTERVIEW_SCORECARD_REVIEW'
  | 'HUMAN_FINAL_DECISION'
  | 'CONDITIONAL_OFFER'
  | 'ACCEPTED'
  | 'DECLINED'
  | 'EXPIRED'
  | 'PLACEMENT_HANDOFF_PENDING'
  | 'EMPLOYER_ACCEPTED'
  | 'EMPLOYER_BLOCKED'
  | 'EMPLOYMENT_READY'
  | 'START_CONFIRMED'
  | 'ASSIGNMENT_ACTIVE'
  | 'END'
  | 'AVAILABLE_FOR_REDEPLOY'
  | 'WITHDRAWN'
  | 'JOB_CLOSED';

/** Reachable from any live stage: a candidate withdrawal and a posting closure. Both neutral. */
export const NEUTRAL_EXITS: readonly ApplicationStage[] = ['WITHDRAWN', 'JOB_CLOSED'];

/**
 * Adverse platform outcomes — a move to one of these needs a recorded human decision. DECLINED
 * (candidate's own choice), EXPIRED (an offer lapsing), WITHDRAWN and JOB_CLOSED are not adverse.
 */
export const ADVERSE_OUTCOMES: readonly ApplicationStage[] = ['HUMAN_NOT_PROGRESSED', 'EMPLOYER_BLOCKED'];

// The main-line graph. Neutral exits (WITHDRAWN/JOB_CLOSED) are added for every non-terminal stage
// by allowedTransitions, so they are not repeated here.
const EDGES: Record<ApplicationStage, readonly ApplicationStage[]> = {
  DRAFT: ['SUBMITTED'],
  SUBMITTED: ['INTAKE_VALIDATION'],
  INTAKE_VALIDATION: ['CV_AND_APPLICATION_ASSESSMENT'],
  CV_AND_APPLICATION_ASSESSMENT: ['EVIDENCE_CLARIFICATION', 'ASSESSMENT_PLAN_ASSIGNED'],
  EVIDENCE_CLARIFICATION: ['CV_AND_APPLICATION_ASSESSMENT', 'ASSESSMENT_PLAN_ASSIGNED'],
  ASSESSMENT_PLAN_ASSIGNED: ['TESTS_INVITED'],
  TESTS_INVITED: ['TESTS_IN_PROGRESS'],
  TESTS_IN_PROGRESS: ['TESTS_SUBMITTED'],
  TESTS_SUBMITTED: ['TEST_MARKING_REVIEW'],
  TEST_MARKING_REVIEW: ['PREINTERVIEW_PACKET_READY'],
  PREINTERVIEW_PACKET_READY: ['HUMAN_REVIEW_PENDING'],
  HUMAN_REVIEW_PENDING: ['HUMAN_INTERVIEW_APPROVED', 'HUMAN_FOLLOWUP', 'HUMAN_NOT_PROGRESSED', 'HUMAN_WAITLIST'],
  // Loops back to the same version or an approved new compatible assessment.
  HUMAN_FOLLOWUP: ['CV_AND_APPLICATION_ASSESSMENT', 'ASSESSMENT_PLAN_ASSIGNED', 'HUMAN_REVIEW_PENDING'],
  // Has expiry and appeal/review; never silently expires into rejection, so any non-progression is
  // an explicit human decision (gated by humanDecision like every adverse move).
  HUMAN_WAITLIST: ['HUMAN_REVIEW_PENDING', 'HUMAN_INTERVIEW_APPROVED', 'HUMAN_NOT_PROGRESSED'],
  HUMAN_INTERVIEW_APPROVED: ['INTERVIEW_SCHEDULED'],
  INTERVIEW_SCHEDULED: ['HUMAN_INTERVIEW_COMPLETED'],
  HUMAN_INTERVIEW_COMPLETED: ['INTERVIEW_SCORECARD_REVIEW'],
  INTERVIEW_SCORECARD_REVIEW: ['HUMAN_FINAL_DECISION'],
  HUMAN_FINAL_DECISION: ['CONDITIONAL_OFFER', 'HUMAN_NOT_PROGRESSED'],
  CONDITIONAL_OFFER: ['ACCEPTED', 'DECLINED', 'EXPIRED'],
  ACCEPTED: ['PLACEMENT_HANDOFF_PENDING'],
  PLACEMENT_HANDOFF_PENDING: ['EMPLOYER_ACCEPTED', 'EMPLOYER_BLOCKED'],
  EMPLOYER_ACCEPTED: ['EMPLOYMENT_READY'],
  EMPLOYMENT_READY: ['START_CONFIRMED'],
  START_CONFIRMED: ['ASSIGNMENT_ACTIVE'],
  ASSIGNMENT_ACTIVE: ['END', 'AVAILABLE_FOR_REDEPLOY'],
  AVAILABLE_FOR_REDEPLOY: ['ASSIGNMENT_ACTIVE', 'END'],
  // Terminal stages: no onward move.
  HUMAN_NOT_PROGRESSED: [],
  DECLINED: [],
  EXPIRED: [],
  EMPLOYER_BLOCKED: [],
  END: [],
  WITHDRAWN: [],
  JOB_CLOSED: [],
};

export const APPLICATION_STAGES = Object.keys(EDGES) as ApplicationStage[];

/** A stage with no onward move: the neutral exits and the various end states. */
export function isTerminal(stage: ApplicationStage): boolean {
  return EDGES[stage].length === 0;
}

export function isAdverseOutcome(stage: ApplicationStage): boolean {
  return ADVERSE_OUTCOMES.includes(stage);
}

/** Every stage a live application may move to next, including the neutral withdrawal/closure exits. */
export function allowedTransitions(from: ApplicationStage): ApplicationStage[] {
  const base = EDGES[from];
  if (base.length === 0) return []; // terminal: no moves, neutral exits included
  return [...base, ...NEUTRAL_EXITS.filter((e) => !base.includes(e))];
}

export interface TransitionContext {
  /** A reviewer with authority has recorded a substantive decision for this move. */
  humanDecision?: boolean;
}

export function canTransition(from: ApplicationStage, to: ApplicationStage, ctx: TransitionContext = {}): boolean {
  if (!allowedTransitions(from).includes(to)) return false;
  if (isAdverseOutcome(to) && !ctx.humanDecision) return false;
  return true;
}

/** Throws a ContractError unless the move is allowed (and, for an adverse outcome, human-decided). */
export function assertTransition(from: ApplicationStage, to: ApplicationStage, ctx: TransitionContext = {}): void {
  if (!allowedTransitions(from).includes(to)) fail('stage', `${from} cannot move to ${to}`);
  if (isAdverseOutcome(to) && !ctx.humanDecision) fail('stage', `moving to ${to} needs a recorded human decision (there is no automated non-progression)`);
}
