import type {
  AttendanceCadence,
  BasePurpose,
  LocalPolicyState,
  PayBand,
  SearchContractType,
  WorkArrangement,
  WorkArrangementStatusState,
} from '@jnn/core';

/**
 * V6/V7 work-arrangement versions, the public job projection, and candidate saved items (§19).
 * The public projection is a DISTINCT, allowlisted view — never the internal job/requisition and
 * never any applicant or confidential commercial data.
 */

export interface WorkArrangementVersion {
  id: string;
  product: 'JNN_R';
  tenantId: string;
  requisitionId: string;
  workArrangement: WorkArrangement;
  baseRef: string | null;
  basePurpose: BasePurpose;
  /** Public coarse area token (e.g. "GB-leeds"); never a candidate address. */
  publicAreaToken: string | null;
  /** Approximate public centroid of the attendance/organisational base; null for base-less remote. */
  baseLat: number | null;
  baseLon: number | null;
  remoteTerritory: string | null;
  attendanceCadence: AttendanceCadence;
  legallyApprovedLocalPolicy: LocalPolicyState;
  approvedReviewRef: string;
  status: WorkArrangementStatusState;
  supersededBy: string | null;
  createdAt: string;
  version: number;
}

export interface PayPublicationRecord {
  id: string;
  product: 'JNN_R';
  tenantId: string;
  jobId: string;
  /** The validated public pay projection, stored as given (already contract-checked). */
  payload: Record<string, unknown>;
  pay: PayBand;
  createdAt: string;
  version: number;
}

export interface PublicJobProjection {
  id: string;
  product: 'JNN_R';
  tenantId: string;
  jobId: string;
  requisitionId: string;
  roleTitle: string;
  summary: string;
  sector: string;
  workArrangement: WorkArrangement;
  contractType: SearchContractType;
  publicAreaToken: string | null;
  baseLat: number | null;
  baseLon: number | null;
  approvedBase: boolean;
  remoteTerritory: string;
  territory: string;
  pay: PayBand;
  status: 'PUBLISHED' | 'CLOSED';
  publishedAt: string;
  updatedAt: string;
  version: number;
}

export interface SavedJob {
  id: string;
  product: 'JNN_R';
  tenantId: string;
  subject: string;
  jobId: string;
  createdAt: string;
}

export interface SavedSearch {
  id: string;
  product: 'JNN_R';
  tenantId: string;
  subject: string;
  /** The opaque, validated query object (coarse location only). */
  query: Record<string, unknown>;
  createdAt: string;
}

export type AlertFrequency = 'INSTANT' | 'DAILY' | 'WEEKLY' | 'PAUSED';

export interface AlertSubscription {
  id: string;
  product: 'JNN_R';
  tenantId: string;
  subject: string;
  savedSearchId: string;
  channel: 'EMAIL' | 'SMS';
  frequency: AlertFrequency;
  /** One-use opaque unsubscribe token (no personal data). */
  unsubscribeToken: string;
  status: 'ACTIVE' | 'UNSUBSCRIBED';
  createdAt: string;
  version: number;
}
