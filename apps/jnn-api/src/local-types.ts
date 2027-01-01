import type { ClearanceStatus, LocationCaseState, ProvisionalDistanceState, RequisitionRoute } from '@jnn/core';

/**
 * Local workforce sourcing and the 30-mile policy (JNN Requirements v5, §17). These records carry
 * opaque references and a status, never a candidate's home address, postcode or coordinates in the
 * clear — those live in a restricted verification vault referenced by id only. A home location never
 * enters an assessment score, an AI prompt, a client view or a shared event.
 */

/** Where the role is actually worked (§17 L01). */
export type BaseType = 'SITE' | 'OFFICE' | 'HYBRID' | 'REMOTE' | 'MOBILE';
export const BASE_TYPES: readonly BaseType[] = ['SITE', 'OFFICE', 'HYBRID', 'REMOTE', 'MOBILE'];

export interface JobBaseVersion {
  id: string;
  product: 'JNN_R';
  tenantId: string;
  requisitionId: string;
  employerRef: string;
  baseType: BaseType;
  /** Publishable town / postcode area only; never the confidential full address. */
  publicArea: string;
  /** Opaque ref to the authorised coordinates in the restricted vault; never the coordinates themselves. */
  coordinatesRef: string | null;
  precisionMetres: string | null;
  workPattern: string;
  primaryBase: boolean;
  effectiveFrom: string;
  approvedBy: string | null;
  status: 'draft' | 'approved';
  hash: string;
  createdAt: string;
  version: number;
}

export interface LocalPolicyVersion {
  id: string;
  product: 'JNN_R';
  tenantId: string;
  routes: RequisitionRoute[];
  maxDistanceMetres: string; // always '48280.32' (30 statute miles)
  method: 'GEODESIC_WGS84';
  legalBasis: string;
  proportionalityNote: string;
  approvedBy: string | null;
  status: 'draft' | 'approved';
  createdAt: string;
  version: number;
}

export interface LocalClaim {
  id: string;
  product: 'JNN_R';
  tenantId: string;
  applicationId: string;
  subject: string;
  /** Opaque vault reference for the postcode/address evidence; never the value in clear. */
  postcodeRef: string;
  intent: 'CURRENT_BASE' | 'RELOCATING';
  confirmed: boolean;
  createdAt: string;
  version: number;
}

export interface LocalCase {
  id: string;
  product: 'JNN_R';
  tenantId: string;
  applicationId: string;
  baseVersionId: string;
  policyVersionId: string;
  claimId: string;
  /** Exact geodesic distance in metres (restricted to the verifier view), or null if unknown. */
  distanceMetres: string | null;
  uncertaintyMetres: string | null;
  provisionalState: ProvisionalDistanceState;
  status: LocationCaseState;
  reviewerRef: string | null;
  evidenceRef: string | null;
  decisionReason: string | null;
  supersededBy: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
}

/** What a recruiter/hirer may see: an outcome and follow-up, never the distance or address. */
export interface LocalStatusView {
  applicationId: string;
  status: LocationCaseState;
  provisionalState: ProvisionalDistanceState;
  followUpRequired: boolean;
}

export type { ClearanceStatus, LocationCaseState, ProvisionalDistanceState };
