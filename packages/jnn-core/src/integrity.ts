import { dateTime, fail, object, oneOf, onlyKeys, requireKeys, str } from './validate';

/**
 * Assessment integrity — pre-interview, self-administered (JNN Requirements v5, §18). The product
 * NEVER claims a remote browser test proves the absence of AI or another person, never watches a
 * candidate live (no webcam, microphone, screen share, keystroke, clipboard or device access), and
 * NEVER makes an automatic adverse decision. These are the only signals that may be recorded, each
 * carrying an opaque ref and a time — no content of the clipboard, camera, other apps or private
 * communications. A "protocol complete" status means the approved controls were completed, not that
 * no assistance occurred. A human adjudicator decides; the later human interview validates capability.
 */
export type IntegrityEventType =
  | 'ATTEMPT_STARTED' | 'ATTEMPT_SUBMITTED' | 'SESSION_REPLAY_FLAG' | 'VARIANT_EXPOSURE_FLAG'
  | 'RESPONSE_VERSION_FLAG' | 'DISCLOSED_PASTE_BLOCK_EVENT' | 'DISCLOSED_VISIBILITY_EVENT'
  | 'CANDIDATE_CLARIFICATION_REQUESTED' | 'ALTERNATE_ATTEMPT_PENDING' | 'HUMAN_REVIEW_REQUESTED'
  | 'PROTOCOL_COMPLETE_REVIEWED';
export const INTEGRITY_EVENT_TYPES: readonly IntegrityEventType[] = [
  'ATTEMPT_STARTED', 'ATTEMPT_SUBMITTED', 'SESSION_REPLAY_FLAG', 'VARIANT_EXPOSURE_FLAG',
  'RESPONSE_VERSION_FLAG', 'DISCLOSED_PASTE_BLOCK_EVENT', 'DISCLOSED_VISIBILITY_EVENT',
  'CANDIDATE_CLARIFICATION_REQUESTED', 'ALTERNATE_ATTEMPT_PENDING', 'HUMAN_REVIEW_REQUESTED',
  'PROTOCOL_COMPLETE_REVIEWED',
];

/** IntegrityCase lifecycle (§18 I04). None of these is an automatic failure or blacklist. */
export type IntegrityCaseState =
  | 'NOT_REQUIRED' | 'POLICY_ACCEPTED' | 'ATTEMPT_ACTIVE' | 'SUBMITTED_UNREVIEWED' | 'CHECK_PENDING'
  | 'REVIEW_REQUIRED' | 'PROTOCOL_COMPLETE_REVIEWED' | 'APPROVED_EQUIVALENT_REVIEWED'
  | 'NOT_VERIFIED_WITH_REASON' | 'SUPERSEDED';
export const INTEGRITY_CASE_STATES: readonly IntegrityCaseState[] = [
  'NOT_REQUIRED', 'POLICY_ACCEPTED', 'ATTEMPT_ACTIVE', 'SUBMITTED_UNREVIEWED', 'CHECK_PENDING',
  'REVIEW_REQUIRED', 'PROTOCOL_COMPLETE_REVIEWED', 'APPROVED_EQUIVALENT_REVIEWED',
  'NOT_VERIFIED_WITH_REASON', 'SUPERSEDED',
];
/** The terminal states a human adjudicator (never the system) may set. */
export const HUMAN_ADJUDICATED_STATES: readonly IntegrityCaseState[] = ['PROTOCOL_COMPLETE_REVIEWED', 'APPROVED_EQUIVALENT_REVIEWED', 'NOT_VERIFIED_WITH_REASON'];

export interface IntegrityEvent {
  schema_version: 1;
  product_id: 'JNN_R';
  case_ref: string;
  attempt_ref: string;
  event_id: string;
  event_type: IntegrityEventType;
  occurred_at: string;
  evidence_ref?: string;
}

const REF = { min: 1, max: 80, pattern: /^[A-Za-z0-9_-]{1,80}$/ } as const;
const REQUIRED: readonly string[] = ['schema_version', 'product_id', 'case_ref', 'attempt_ref', 'event_id', 'event_type', 'occurred_at'];

/**
 * Validate a minimal integrity event. `product_id` is fixed to JNN_R — the integrity stream is
 * product-scoped and never carries another product's events. Any key beyond the allowlist (e.g. a
 * clipboard payload, a video frame, device data) is rejected outright.
 */
export function validateIntegrityEvent(input: unknown): IntegrityEvent {
  const o = object(input, '');
  onlyKeys(o, [...REQUIRED, 'evidence_ref'], '');
  requireKeys(o, REQUIRED, '');
  if (o.schema_version !== 1) fail('schema_version', 'must be 1');
  if (o.product_id !== 'JNN_R') fail('product_id', 'the integrity stream is JNN_R only');
  const event: IntegrityEvent = {
    schema_version: 1,
    product_id: 'JNN_R',
    case_ref: str(o.case_ref, 'case_ref', REF),
    attempt_ref: str(o.attempt_ref, 'attempt_ref', REF),
    event_id: str(o.event_id, 'event_id', REF),
    event_type: oneOf(o.event_type, INTEGRITY_EVENT_TYPES, 'event_type'),
    occurred_at: dateTime(o.occurred_at, 'occurred_at'),
  };
  if (o.evidence_ref !== undefined) event.evidence_ref = str(o.evidence_ref, 'evidence_ref', REF);
  return event;
}

/**
 * A guard used wherever integrity influences a decision. Integrity is kept SEPARATE from the merit
 * score, eligibility, local clearance and the hiring decision; it can never, on its own, cause a
 * rejection, score reduction or automatic adverse outcome. Call this before applying any integrity
 * signal to an outcome path — it throws if that path is adverse and automatic.
 */
export function assertNoAutomaticAdverse(context: { automatic: boolean; adverse: boolean }): void {
  if (context.automatic && context.adverse) {
    fail('integrity', 'an integrity signal can never produce an automatic adverse outcome; a human adjudicator must decide');
  }
}

/** Whether a case state is one that only a human adjudicator may set (not the system). */
export function isHumanAdjudicated(state: IntegrityCaseState): boolean {
  return HUMAN_ADJUDICATED_STATES.includes(state);
}
