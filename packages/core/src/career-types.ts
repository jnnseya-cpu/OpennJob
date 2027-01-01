/**
 * OpennJob campaign — additive candidate-side career campaign types (spec: docs/OPENNJOB-CAMPAIGN-SPEC.md).
 *
 * These are a private, per-user sidecar on top of the existing OpenNJob domain. They never
 * replace Profile, Job, Application, the match score or the safety policy. Every record is
 * keyed by userId and scoped by the authenticated subject. Sensitive free text (CV text,
 * evidence, private captured adverts, notes) is encrypted at rest by the repository layer;
 * the types here are the decrypted domain shape the services work with.
 *
 * Phase 1 covers campaigns (JH-01), the evidence vault (JH-02), manual opportunity capture
 * and dedupe/freshness (JH-04/05) and the application-link timeline (JH-10). Later phases add
 * the priority score, documents, CRM, tasks, interviews, offers and analytics.
 */

// ----- JH-01 campaign -----------------------------------------------------------------

export type CampaignStatus = 'draft' | 'active' | 'paused' | 'completed' | 'archived';
export const CAMPAIGN_STATUSES: readonly CampaignStatus[] = ['draft', 'active', 'paused', 'completed', 'archived'];

export type CampaignGoal = 'fast_return' | 'advancement' | 'contract_interim' | 'transition';
export const CAMPAIGN_GOALS: readonly CampaignGoal[] = ['fast_return', 'advancement', 'contract_interim', 'transition'];

/**
 * A candidate's private campaign. Reuses `Profile.preferences` and the passport as canonical;
 * these fields supplement them. `configVersion` gives optimistic-concurrency checks
 * (`expectedVersion`) so a stale client cannot silently overwrite. Nothing here changes the
 * existing min-score, auto threshold or standing authorisation — those stay separate and are
 * shown to the candidate as distinct controls.
 */
export interface Campaign {
  id: string;
  userId: string;
  status: CampaignStatus;
  goal: CampaignGoal;
  /** IANA timezone, e.g. "Europe/London". Used for working-day reminders (Phase 3). */
  timezone: string;
  /** ISO weekday numbers 1 (Mon) .. 7 (Sun) the candidate treats as working days. */
  workingDays: number[];
  /** Add-on daily targets; advisory, never the existing application limit. */
  dailyApplicationTarget: number;
  dailyContactTarget: number;
  /** Add-on tasks the candidate has enabled. No background AI spend when a flag is off or the campaign is paused. */
  enabledTasks: { reminders: boolean; weeklyReview: boolean; planning: boolean };
  /** Candidate-stated hard constraints (e.g. "no relocation"). Advisory to priority; never a hiring determination. */
  hardConstraints: string[];
  /** Bumped on every approved change; clients pass it back as expectedVersion. */
  configVersion: number;
  createdAt: string;
  updatedAt: string;
}

// ----- JH-02 evidence vault -----------------------------------------------------------

export type CvRevisionOrigin = 'profile' | 'paste' | 'upload';
export type CvRevisionState = 'draft' | 'confirmed';

/**
 * An immutable snapshot of the candidate's master CV text at a point in time. `Profile.cvText`
 * stays the master for the old flows; these revisions let the campaign freeze exactly what a
 * submitted document was built from, and detect when later edits make analysis stale.
 */
export interface CvRevision {
  id: string;
  userId: string;
  revisionNo: number;
  cvText: string;
  /** SHA-256 of the normalised text; dedupes a no-op snapshot. */
  contentHash: string;
  origin: CvRevisionOrigin;
  sourceLocator?: string;
  supersedesId?: string;
  confirmationState: CvRevisionState;
  createdAt: string;
}

export type EvidenceClaimKind = 'role' | 'project' | 'education' | 'skill' | 'language' | 'achievement' | 'positioning';
export const EVIDENCE_CLAIM_KINDS: readonly EvidenceClaimKind[] = ['role', 'project', 'education', 'skill', 'language', 'achievement', 'positioning'];

/**
 * Verification lifecycle. `independently_verified` is only set when a genuine authorised source
 * or process exists — candidate self-confirmation is NOT independent verification (JH-T11).
 */
export type EvidenceVerificationState =
  | 'extracted_unreviewed'
  | 'self_confirmed'
  | 'document_supported'
  | 'independently_verified'
  | 'disputed'
  | 'retired';
export const EVIDENCE_VERIFICATION_STATES: readonly EvidenceVerificationState[] = [
  'extracted_unreviewed',
  'self_confirmed',
  'document_supported',
  'independently_verified',
  'disputed',
  'retired',
];

export type EvidenceConfidence = 'low' | 'medium' | 'high';

/**
 * A single, structured, candidate-reviewable claim from a reviewed CV revision or a supplied
 * document/note. `value` is a structured object (stored encrypted as JSON). Never a declaration:
 * convictions, clearance, health, safeguarding and fitness-to-practise stay in the passport /
 * own-answers and are never copied here.
 */
export interface EvidenceClaim {
  claimId: string;
  userId: string;
  /** The CV revision (or other evidence reference) this claim came from. */
  revisionId: string;
  kind: EvidenceClaimKind;
  /** Structured claim payload; shape depends on kind. Encrypted at rest. */
  value: Record<string, unknown>;
  /** Verbatim evidence snippet or the candidate's own note. Encrypted at rest. */
  evidenceSnippet?: string;
  /** Where in the source the evidence is (e.g. "cv:paragraph:3"). Not personal data. */
  sourceLocator?: string;
  verificationState: EvidenceVerificationState;
  confidence?: EvidenceConfidence;
  confirmedAt?: string;
  /** The claimId this one supersedes (a correction), if any. */
  supersedes?: string;
  /** True when the claim holds sensitive information the candidate marked confidential. */
  sensitive: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

// ----- JH-04 / JH-05 opportunity capture, dedupe, freshness ---------------------------

export type OpportunitySourceType = 'platform' | 'link' | 'paste' | 'manual_lead' | 'employer_board' | 'alert';
export const OPPORTUNITY_SOURCE_TYPES: readonly OpportunitySourceType[] = ['platform', 'link', 'paste', 'manual_lead', 'employer_board', 'alert'];

export type OpportunityFreshness =
  | 'verified_live'
  | 'first_seen'
  | 'stale_unverified'
  | 'expired'
  | 'closed'
  | 'unavailable'
  | 'source_blocked'
  | 'signal_only';
export const OPPORTUNITY_FRESHNESS: readonly OpportunityFreshness[] = [
  'verified_live',
  'first_seen',
  'stale_unverified',
  'expired',
  'closed',
  'unavailable',
  'source_blocked',
  'signal_only',
];

export type OpportunityStatus = 'captured' | 'qualified' | 'review' | 'blocked' | 'signal_only' | 'pursued' | 'archived' | 'expired' | 'closed';
export const OPPORTUNITY_STATUSES: readonly OpportunityStatus[] = ['captured', 'qualified', 'review', 'blocked', 'signal_only', 'pursued', 'archived', 'expired', 'closed'];

/**
 * A candidate's private view of a vacancy they are pursuing or considering. May reference a
 * canonical shared Job (`jobId`) or be a wholly manual capture (paste/link/lead). The private
 * snapshot (full description, salary text, capture notes) is encrypted; the display/dedup fields
 * are plain so the radar can list and deduplicate without decrypting every row.
 */
export interface OpportunitySnapshot {
  /** Full advert description as captured. Encrypted at rest. */
  description?: string;
  /** Salary/rate as written (free text, may be absent). Encrypted at rest. */
  salaryText?: string;
  /** The candidate's own private capture notes. Encrypted at rest. */
  notes?: string;
  /** How it was captured (e.g. "pasted by candidate", "from saved job"). Encrypted at rest. */
  captureProvenance?: string;
}

export interface OpportunityRecord {
  id: string;
  userId: string;
  campaignId: string;
  /** Canonical shared Job id when safely resolved; null for a manual-only capture. */
  jobId: string | null;
  sourceType: OpportunitySourceType;
  /** The source URL or reference, when supplied. Not highly sensitive; used for dedupe/redirect. */
  sourceRef?: string;
  /** Conservative dedupe key (see canonicalOpportunityKey). */
  canonicalKey: string;
  title: string;
  employer: string;
  location?: string;
  /** Distinguish a recruitment agency advert from the end employer, when known. */
  agency?: string;
  snapshot: OpportunitySnapshot;
  postedAt?: string;
  closingAt?: string;
  firstSeenAt: string;
  lastVerifiedAt?: string;
  freshness: OpportunityFreshness;
  status: OpportunityStatus;
  createdAt: string;
  updatedAt: string;
}

// ----- JH-10 application link + milestone timeline ------------------------------------

export type ApplicationLinkRoute = 'platform' | 'manual';

/**
 * Binds a candidate's opportunity to either a canonical OpenNJob application (`applicationId`)
 * or an external manual record (`externalRef`). It never creates a second application engine: the
 * existing application service stays the authority for real status and receipts.
 */
export interface ApplicationLink {
  id: string;
  userId: string;
  opportunityId: string;
  /** Canonical OpenNJob application id, when pursued through the platform. */
  applicationId: string | null;
  /** A candidate-reported external application reference, when applied off-platform. */
  externalRef: string | null;
  openingReason: string;
  routeType: ApplicationLinkRoute;
  createdAt: string;
  updatedAt: string;
}

/** Additive campaign milestones — they annotate, never drive, the existing application state machine. */
export type MilestoneType =
  | 'opportunity_saved'
  | 'analysis_completed'
  | 'pack_ready'
  | 'candidate_approved'
  | 'submission_reported'
  | 'receipt_confirmed'
  | 'recruiter_screen'
  | 'interview_scheduled'
  | 'interview_completed'
  | 'final_stage'
  | 'offer_received'
  | 'offer_declined'
  | 'offer_accepted'
  | 'start_confirmed'
  | 'rejected'
  | 'withdrawn'
  | 'on_hold';
export const MILESTONE_TYPES: readonly MilestoneType[] = [
  'opportunity_saved',
  'analysis_completed',
  'pack_ready',
  'candidate_approved',
  'submission_reported',
  'receipt_confirmed',
  'recruiter_screen',
  'interview_scheduled',
  'interview_completed',
  'final_stage',
  'offer_received',
  'offer_declined',
  'offer_accepted',
  'start_confirmed',
  'rejected',
  'withdrawn',
  'on_hold',
];

export type MilestoneSource = 'candidate_reported' | 'canonical' | 'system';

export interface CampaignMilestone {
  id: string;
  userId: string;
  applicationLinkId: string;
  eventType: MilestoneType;
  occurredAt: string;
  sourceType: MilestoneSource;
  /** The canonical event id when derived from a platform event; unique per user to dedupe. */
  sourceEventId?: string;
  /** Optional free-text note. Encrypted at rest. */
  note?: string;
  supersedesId?: string;
  createdAt: string;
}

// ----- JH-11 relationship CRM -----

export const CONTACT_CONFIDENCE = ['confirmed', 'likely', 'unknown'] as const;
export type ContactConfidence = (typeof CONTACT_CONFIDENCE)[number];
export const CONTACT_REPLY_STATES = ['none', 'replied', 'opted_out', 'invalid', 'suppressed'] as const;
export type ContactReplyState = (typeof CONTACT_REPLY_STATES)[number];
export const CONTACT_RELATIONSHIPS = ['recruiter', 'hiring_manager', 'former_colleague', 'client', 'supplier', 'alumni', 'other'] as const;
export type ContactRelationship = (typeof CONTACT_RELATIONSHIPS)[number];

/** The maximum follow-ups to one contact/application (JH-11 frequency cap). */
export const MAX_FOLLOWUPS = 3;

export interface CareerContact {
  id: string;
  userId: string;
  name: string;
  role?: string;
  organisation?: string;
  email?: string;
  link?: string;
  source?: string;
  relationshipType: ContactRelationship;
  confidence: ContactConfidence;
  preferredChannel?: string;
  lastInteractionAt?: string;
  nextActionAt?: string;
  replyState: ContactReplyState;
  opportunityIds: string[];
  notes?: string;
  followUpCount: number;
  createdAt: string;
  updatedAt: string;
}

// ----- JH-12 follow-up tasks -----

export const CAMPAIGN_TASK_TYPES = ['followup_review', 'network', 'prep', 'interview', 'resolve_uncertain'] as const;
export type CampaignTaskType = (typeof CAMPAIGN_TASK_TYPES)[number];
export const CAMPAIGN_TASK_STATUSES = ['pending', 'done', 'cancelled', 'snoozed'] as const;
export type CampaignTaskStatus = (typeof CAMPAIGN_TASK_STATUSES)[number];

export interface CampaignTask {
  id: string;
  userId: string;
  opportunityId?: string;
  applicationLinkId?: string;
  contactId?: string;
  type: CampaignTaskType;
  dueAt: string;
  timezone: string;
  sequenceIndex: number;
  status: CampaignTaskStatus;
  reason: string;
  /** Uniqueness key userId:applicationLinkId:sequence:version to make generation idempotent. */
  dedupeKey?: string;
  createdAt: string;
  updatedAt: string;
}

// ----- JH-15 offers -----

export const OFFER_STATUSES = ['received', 'accepted', 'declined', 'withdrawn', 'expired'] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];
export const PAY_PERIODS = ['year', 'day', 'hour'] as const;
export type PayPeriodKind = (typeof PAY_PERIODS)[number];

export interface CareerOffer {
  id: string;
  userId: string;
  applicationLinkId?: string;
  employer: string;
  role: string;
  amount?: number;
  currency?: string;
  period?: PayPeriodKind;
  /** Editable assumptions for a day/hour rate's annual equivalent. */
  billableDaysPerYear?: number;
  hoursPerDay?: number;
  employmentType?: string;
  startDate?: string;
  expiresAt?: string;
  status: OfferStatus;
  /** Candidate free-text notes; encrypted at rest. */
  notes?: string;
  /** Whether the recorded values are stated by the employer (true) or the candidate's estimate. */
  valuesStated: boolean;
  createdAt: string;
  updatedAt: string;
}

// ----- JH-08 employer watchlist (candidate-entered; no automated scraping) -----

export const WATCH_STATUSES = ['watching', 'paused', 'archived'] as const;
export type WatchStatus = (typeof WATCH_STATUSES)[number];

export interface EmployerWatch {
  id: string;
  userId: string;
  campaignId: string;
  employer: string;
  /** An official careers URL the candidate supplied. Never auto-fetched without a source check. */
  officialUrl?: string;
  status: WatchStatus;
  notes?: string;
  lastCheckedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface EmployerSignal {
  id: string;
  userId: string;
  watchId: string;
  /** Candidate-recorded observation only (e.g. "saw a LinkedIn post about hiring"). */
  summary: string;
  sourceRef?: string;
  observedAt: string;
  confidence: 'low' | 'medium' | 'high';
  createdAt: string;
}

/**
 * JH-14 provenance for an outcome record. The candidate states which it is; the platform never
 * upgrades a weaker label to a stronger one and never fabricates an `explicit_feedback`.
 * - explicit_feedback: the employer/recruiter actually said it (quotable).
 * - candidate_observation: the candidate's own read of what happened (not the employer's words).
 * - ai_hypothesis: a tentative, clearly-unconfirmed suggestion (never a stated cause).
 * - unknown: no basis recorded.
 */
export type FeedbackProvenance = 'explicit_feedback' | 'candidate_observation' | 'ai_hypothesis' | 'unknown';
export const FEEDBACK_PROVENANCES: readonly FeedbackProvenance[] = ['explicit_feedback', 'candidate_observation', 'ai_hypothesis', 'unknown'];

/** What actually happened to the application. "no_response" is explicitly NOT a rejection. */
export type OutcomeDisposition = 'rejected' | 'withdrawn' | 'no_response' | 'progressed' | 'on_hold' | 'other';
export const OUTCOME_DISPOSITIONS: readonly OutcomeDisposition[] = ['rejected', 'withdrawn', 'no_response', 'progressed', 'on_hold', 'other'];

export interface OutcomeFeedbackRecord {
  id: string;
  userId: string;
  /** The application link this outcome concerns. */
  linkId: string;
  disposition: OutcomeDisposition;
  provenance: FeedbackProvenance;
  /** The actual words, candidate-entered. Encrypted at rest. Never generated by the platform. */
  feedbackText?: string;
  /** Optional free label for the stage, e.g. "after first interview". Encrypted at rest. */
  stage?: string;
  occurredAt: string;
  createdAt: string;
}

// ----- JH-06 candidate opportunity qualification (two distinct scores) -----

/** The seven campaign-priority components and their default weights (sum 100). Versioned. */
export const PRIORITY_MODEL_VERSION = 'jh-priority-v1';
export type PriorityComponentKey =
  | 'match'
  | 'target_track'
  | 'technical_evidence'
  | 'seniority'
  | 'geography'
  | 'compensation'
  | 'freshness';
export const PRIORITY_WEIGHTS: Record<PriorityComponentKey, number> = {
  match: 40,
  target_track: 15,
  technical_evidence: 10,
  seniority: 10,
  geography: 10,
  compensation: 10,
  freshness: 5,
};

export type ComponentState = 'assessed' | 'unknown' | 'blocked';

export interface QualificationComponent {
  key: PriorityComponentKey;
  weight: number;
  state: ComponentState;
  /** Fraction 0..1 of the component's weight earned; present only when assessed. */
  value?: number;
  evidenceClaimIds: string[];
  sourceRefs: string[];
  reason: string;
}

export type QualificationRecommendation =
  | 'pursue'
  | 'strategic_review'
  | 'review'
  | 'lower_priority'
  | 'blocked_by_preference'
  | 'needs_evidence';

export interface QualificationBlocker {
  code: string;
  reason: string;
  candidateAction?: string;
}

export interface OpportunityQualification {
  opportunityId: string;
  jobRevisionHash: string;
  evidenceRevisionId: string;
  modelVersion: string;
  originalMatch: { score: number; eligible: boolean; unmetEssential: string[] };
  /** null when no component could be assessed (coverage 0). */
  priorityScore: number | null;
  coverage: number;
  components: QualificationComponent[];
  blockers: QualificationBlocker[];
  recommendation: QualificationRecommendation;
}
