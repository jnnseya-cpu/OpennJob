/**
 * Privacy / data-subject requests and assessment challenges (annex §8, DP duties; §16.4/§18
 * candidate rights). A person can ask to access or erase their own JNN-R record and can challenge
 * an assessment criterion. Erasure revokes product access and is scoped; it NEVER auto-deletes
 * records under a statutory retention duty or a legal hold. No request, and no challenge, ever
 * touches another tenant's or another person's data.
 */
export type PrivacyRequestType = 'ACCESS' | 'ERASURE';
export type PrivacyRequestStatus = 'open' | 'actioned' | 'refused_legal_hold';

export interface PrivacyRequest {
  id: string;
  product: 'JNN_R';
  tenantId: string;
  subject: string; // the data subject's opaque account subject
  type: PrivacyRequestType;
  status: PrivacyRequestStatus;
  scope: string | null; // what the data-protection lead actioned
  legalHold: boolean;
  createdAt: string;
  resolvedAt: string | null;
  resolutionNote: string | null;
  version: number;
}

export type ChallengeStatus = 'open' | 'reviewed';

export interface Challenge {
  id: string;
  product: 'JNN_R';
  tenantId: string;
  applicationId: string;
  subject: string;
  criterionRef: string;
  detail: string;
  status: ChallengeStatus;
  createdAt: string;
  reviewedAt: string | null;
  reviewNote: string | null;
  version: number;
}
