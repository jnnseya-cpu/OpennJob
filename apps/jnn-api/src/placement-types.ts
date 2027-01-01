import type { Product } from './types';

/**
 * Offers, placement handoff and assignment (R06/R07, R44, §3.3, §15.5, R-T42).
 *
 * An offer carries only approved terms (route, quote, start date, KID). Acceptance creates ONE
 * placement intent — a duplicate handoff returns the same intent, never a second. No actual start
 * happens until a real employer readiness receipt is recorded (manual by default; the VERYX bridge
 * is off). No payroll, RTW, bank or tax data lives here — only permitted placement statuses.
 */

export type EmploymentRoute = 'DIRECT_PAYE_SUPPLY' | 'UMBRELLA_EMPLOYMENT_SUPPLY' | 'DIRECT_EMPLOYMENT_INTERNAL' | 'EXTERNAL_DIRECT_HIRE';

export type OfferStatus = 'offered' | 'accepted' | 'declined' | 'expired';

export interface Offer {
  id: string;
  product: Product;
  tenantId: string;
  applicationId: string;
  requisitionId: string;
  route: EmploymentRoute;
  quoteId: string;
  startDate: string;
  /** Reference to the Key Information Document shown to the worker (timing matters, §3.3). */
  kidRef: string;
  rateNote: string;
  status: OfferStatus;
  decisionReviewId: string;
  createdAt: string;
  decidedAt: string | null;
  version: number;
}

export type IntentStatus = 'awaiting_employer_receipt' | 'employer_accepted' | 'employer_blocked';

export interface PlacementIntent {
  id: string;
  product: Product;
  tenantId: string;
  applicationId: string;
  requisitionId: string;
  offerId: string;
  route: EmploymentRoute;
  handoffChannel: 'manual' | 'veryx_bridge';
  handoffReceiptRef: string | null;
  status: IntentStatus;
  readiness: 'PENDING_CHECKS' | 'READY_TO_START' | null;
  blockers: string[];
  startConfirmedDate: string | null;
  createdAt: string;
  version: number;
}
