import type { IntegrityCaseState, IntegrityEventType } from '@jnn/core';

/**
 * Assessment-integrity records (§18). The product keeps integrity SEPARATE from the merit score,
 * eligibility and the hiring decision, never watches a candidate live, and never makes an automatic
 * adverse decision. Events carry only a type, a time and opaque references — never clipboard,
 * camera, keystroke or device content. A "protocol complete" status means the approved controls
 * were completed, not that no assistance occurred.
 */
export type IntegrityMode =
  | 'SELF_ADMINISTERED_INDEPENDENT'
  | 'SELF_ADMINISTERED_AUTHENTICITY_SEQUENCE'
  | 'ACCESSIBLE_EQUIVALENT'
  | 'LATER_HUMAN_INTERVIEW_VALIDATION';
export const INTEGRITY_MODES: readonly IntegrityMode[] = [
  'SELF_ADMINISTERED_INDEPENDENT', 'SELF_ADMINISTERED_AUTHENTICITY_SEQUENCE', 'ACCESSIBLE_EQUIVALENT', 'LATER_HUMAN_INTERVIEW_VALIDATION',
];

export interface IntegrityPolicyVersion {
  id: string;
  product: 'JNN_R';
  tenantId: string;
  blueprintRef: string;
  mode: IntegrityMode;
  instructions: string;
  permittedAids: string;
  requiredVerification: boolean;
  reasonableAdjustments: string;
  approvedBy: string;
  status: 'approved';
  createdAt: string;
  version: number;
}

export interface IntegrityEventRecord {
  eventId: string;
  eventType: IntegrityEventType;
  occurredAt: string;
  evidenceRef: string | null;
}

export interface IntegrityCase {
  id: string;
  product: 'JNN_R';
  tenantId: string;
  applicationId: string;
  attemptRef: string;
  status: IntegrityCaseState;
  events: IntegrityEventRecord[];
  claimantExplanation: string | null;
  adjudicatorRef: string | null;
  decisionReason: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface AuthenticityVerification {
  id: string;
  product: 'JNN_R';
  tenantId: string;
  caseId: string;
  freshItemVersion: string;
  responseRef: string;
  status: 'PENDING' | 'OBJECTIVE_MARKED' | 'EXPERT_REVIEWED';
  mark: number | null;
  expiresAt: string;
  createdAt: string;
  version: number;
}
