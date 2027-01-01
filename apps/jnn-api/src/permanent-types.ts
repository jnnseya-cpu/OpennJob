import type { PermanentStage, RequisitionRoute } from '@jnn/core';

/**
 * Permanent, fixed-term and internal/group recruitment (§16). These routes do NOT use the
 * temporary-worker payroll/assignment path: the client is the legal employer, JNN earns a
 * recruitment/introduction fee, and no KID, timesheet, wage or bank detail lives here. A fee is a
 * DRAFT obligation until finance records the real invoice; nothing here issues an invoice or moves
 * money, and the candidate is never charged.
 */

export interface RouteApproval {
  id: string;
  product: 'JNN_R';
  tenantId: string;
  requisitionId: string;
  route: RequisitionRoute;
  employingEntityRef: string;
  salaryPence: number | null;
  currency: string;
  feeBps: number | null;
  approvedBy: string;
  createdAt: string;
  version: number;
}

export interface RoleBlueprintV2 {
  id: string;
  product: 'JNN_R';
  tenantId: string;
  requisitionId: string;
  sections: { section: 'CV' | 'APPLICATION' | 'COMPETENCY' | 'BEHAVIOUR' | 'TECHNICAL'; weight: number }[];
  responsibilitiesRef: string;
  approvedBy: string;
  status: 'approved';
  createdAt: string;
  version: number;
}

export type PermanentOfferStatus = 'extended' | 'accepted' | 'declined' | 'expired';

export interface PermanentOffer {
  id: string;
  product: 'JNN_R';
  tenantId: string;
  applicationId: string;
  requisitionId: string;
  route: RequisitionRoute;
  salaryPence: number;
  currency: string;
  startDate: string;
  probationMonths: number;
  status: PermanentOfferStatus;
  createdAt: string;
  version: number;
}

export interface PermanentHire {
  id: string;
  product: 'JNN_R';
  tenantId: string;
  applicationId: string;
  offerId: string;
  requisitionId: string;
  route: RequisitionRoute;
  stage: PermanentStage;
  readiness: 'PENDING_CHECKS' | 'READY_TO_START' | null;
  startDate: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export type FeeStatus = 'draft' | 'invoice_recorded' | 'credited';

export interface PlacementFeeObligation {
  id: string;
  product: 'JNN_R';
  tenantId: string;
  hireId: string;
  mandateRef: string;
  salaryPence: number;
  feeBps: number;
  vatBps: number;
  feeExVatPence: number;
  vatPence: number;
  invoiceGrossPence: number;
  trigger: 'ON_SIGNATURE' | 'ON_MILESTONE' | 'ON_CONFIRMED_START';
  status: FeeStatus;
  invoiceRef: string | null;
  createdAt: string;
  version: number;
}

export interface FeeGuaranteeCase {
  id: string;
  product: 'JNN_R';
  tenantId: string;
  feeId: string;
  rebateBps: number;
  creditExVatPence: number;
  creditVatPence: number;
  creditGrossPence: number;
  netFeeExVatPence: number;
  reason: string;
  status: 'proposed' | 'approved';
  createdAt: string;
  version: number;
}

export interface TransferFeeAssessment {
  id: string;
  product: 'JNN_R';
  tenantId: string;
  applicationId: string;
  firstStartDate: string;
  lastWorkedDate: string;
  longestGapDays: number;
  fourteenWeekEnd: string;
  eightWeekEnd: string;
  relevantPeriodEnd: string;
  resetByGap: boolean;
  reviewerRef: string | null;
  decision: string | null;
  createdAt: string;
  version: number;
}
