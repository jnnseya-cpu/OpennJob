import type { AssessmentResult, CriterionSection } from '@jnn/core';
import type { ApplicationStage } from '@jnn/core';
import type { Product } from './types';

/**
 * Composite assessment, interview packet, human review and interviews (R05, §14.5, R41–R43).
 *
 * The composite assessment is the deterministic @jnn/core result, stored with the exact input
 * hash it was computed from. The packet is an advisory human-review artefact pinned to that
 * assessment. A human decision is recorded immutably and is the ONLY thing that can move an
 * application to an interview, an offer, or a non-progression — never a client, agent or score.
 */

export interface CompositeAssessment {
  id: string;
  product: Product;
  tenantId: string;
  applicationId: string;
  requisitionId: string;
  result: AssessmentResult;
  /** Hash of the marks this was computed from; a later build supersedes when the marks change. */
  inputHash: string;
  supersedes: string | null;
  createdAt: string;
  createdBy: string;
}

export interface SectionCoverage {
  section: CriterionSection;
  assessedWeight: number;
  sectionWeight: number;
}

export interface InterviewPacket {
  id: string;
  product: Product;
  tenantId: string;
  applicationId: string;
  requisitionId: string;
  assessmentId: string;
  /** Equals the assessment's inputHash; if the marks change the packet is stale (R42). */
  inputHash: string;
  recommendation: AssessmentResult['recommendation'];
  scoreSummary: AssessmentResult['score_summary'];
  sectionCoverage: SectionCoverage[];
  unknownsAndContradictions: string[];
  /** Availability/pay-basis note is shown separately from merit (§14.5). */
  availabilityNote: string;
  proposedQuestions: string[];
  createdAt: string;
  createdBy: string;
}

export type ReviewDecision =
  | 'HUMAN_INTERVIEW_APPROVED'
  | 'HUMAN_FOLLOWUP'
  | 'HUMAN_NOT_PROGRESSED'
  | 'HUMAN_WAITLIST'
  | 'CONDITIONAL_OFFER';

export interface HumanReviewRecord {
  id: string;
  product: Product;
  tenantId: string;
  applicationId: string;
  reviewerId: string;
  fromStage: ApplicationStage;
  decision: ReviewDecision;
  /** Substantive, evidence-based reason the human recorded (R-T38/R-T39). */
  reason: string;
  packetId: string;
  packetInputHash: string;
  supersedes: string | null;
  createdAt: string;
}

export type InterviewStatus = 'scheduled' | 'completed' | 'cancelled';

export interface Interview {
  id: string;
  product: Product;
  tenantId: string;
  applicationId: string;
  kind: 'internal_recruiter' | 'client' | 'technical';
  status: InterviewStatus;
  slot: string;
  participants: string[];
  authorisedByReviewId: string;
  createdAt: string;
  version: number;
}
