import type { ProhibitedFlag } from '@jnn/core';
import type { Product } from './types';

/**
 * CRM, requisition, quote and rubric records (R02, §3.1, §6 data model).
 *
 * These carry business data (company names, role requirements, rates) — NOT candidate personal
 * data. Client contact details are held as opaque refs with a lawful basis, never in clear
 * (data minimisation, §11). Every record is tenant-scoped and versioned.
 */

export type ProspectStatus = 'new' | 'verified' | 'duplicate_review' | 'rejected';

export interface CompanyProspect {
  id: string;
  product: Product;
  tenantId: string;
  legalName: string;
  knownAliases: string[];
  sourceBasis: string; // how the lead was sourced and the lawful basis (legitimate business data only)
  status: ProspectStatus;
  linkedClientId: string | null;
  /** When a look-alike already exists, the ids it may duplicate — for human review, never auto-merged (R-T01). */
  possibleDuplicateOf: string[];
  createdAt: string;
  updatedAt: string;
  version: number;
}

export type CreditStatus = 'ok' | 'hold' | 'unknown';
export type ContractStatus = 'none' | 'pending' | 'signed';

export interface ClientAccount {
  id: string;
  product: Product;
  tenantId: string;
  legalName: string;
  prospectId: string | null;
  creditStatus: CreditStatus;
  contractStatus: ContractStatus;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export type MandateStatus = 'proposed' | 'approved' | 'expired' | 'withdrawn';

export interface Mandate {
  id: string;
  product: Product;
  tenantId: string;
  clientId: string;
  scope: string; // roles/sectors the mandate authorises
  status: MandateStatus;
  approvedBy: string | null; // membership id
  createdAt: string;
  updatedAt: string;
  version: number;
}

export type PayBasis = 'hourly' | 'daily' | 'annual' | 'unspecified';

export interface AdvertisedRate {
  min: number;
  max: number;
  currency: string; // ISO 4217, e.g. GBP
  period: PayBasis;
}

export type RequisitionStatus = 'draft' | 'gated' | 'approved' | 'rejected' | 'withdrawn';

/** The gates that must all clear before a requisition can be approved for publishing (R-T02). */
export interface RequisitionGates {
  mandateApproved: boolean;
  quoteApproved: boolean; // an approved, unexpired rate quote
  rubricApproved: boolean;
  payBasisClear: boolean; // a worker wage/assignment basis must be disclosed and unambiguous
  clientCreditOk: boolean; // no client credit hold
}

export interface Requisition {
  id: string;
  product: Product;
  tenantId: string;
  clientId: string;
  mandateId: string | null;
  roleTitle: string;
  hours: string;
  startDate: string | null;
  endDate: string | null;
  requirements: string[];
  payBasis: PayBasis;
  advertisedRate: AdvertisedRate | null;
  source: string;
  status: RequisitionStatus;
  gates: RequisitionGates;
  quoteRequestId: string | null;
  rubricVersionId: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export type QuoteStatus = 'requested' | 'approved' | 'rejected' | 'expired';

export interface QuoteRequest {
  id: string;
  product: Product;
  tenantId: string;
  requisitionId: string;
  clientId: string;
  route: string; // employment route described (actual employer decides; JNN records intent)
  rateInputs: string;
  status: QuoteStatus;
  localApprovalRef: string;
  externalQuoteReference: string | null; // optional; a real external quote id when one exists
  approvedRate: AdvertisedRate | null;
  validUntil: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export type RubricStatus = 'draft' | 'approved' | 'rejected';

export interface RubricCriterion {
  criterion_id: string;
  section: 'CV' | 'APPLICATION' | 'COMPETENCY' | 'BEHAVIOUR';
  text: string;
  weight: number;
}

export interface RubricSection {
  section: 'CV' | 'APPLICATION' | 'COMPETENCY' | 'BEHAVIOUR';
  weight: number;
}

export interface RubricVersion {
  id: string;
  product: Product;
  tenantId: string;
  requisitionId: string;
  version: number;
  purpose: string;
  sections: RubricSection[];
  criteria: RubricCriterion[];
  status: RubricStatus;
  fairnessFlags: ProhibitedFlag[];
  /** Set once approved: an immutable signed hash of the frozen rubric (R-T03). */
  lockedHash: string | null;
  approvedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export type AdRevisionStatus = 'draft' | 'reviewed';

export interface AdRevision {
  id: string;
  product: Product;
  tenantId: string;
  requisitionId: string;
  rubricVersionId: string | null;
  locale: string;
  text: string;
  status: AdRevisionStatus;
  previewHash: string;
  createdAt: string;
  version: number;
}
