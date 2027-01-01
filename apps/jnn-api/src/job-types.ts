import type { ApplicationStage } from '@jnn/core';
import type { AdvertisedRate } from './crm-types';
import type { ChannelStatus } from './ports';

/** How a role is worked; also the advertised attendance expectation (§17 L01/L02). */
export type WorkMode = 'ONSITE' | 'HYBRID' | 'REMOTE';
export const WORK_MODES: readonly WorkMode[] = ['ONSITE', 'HYBRID', 'REMOTE'];
import type { Product } from './types';

/**
 * Published jobs and candidate applications (R03, §3.2, §8 public site).
 *
 * A job is a frozen snapshot of an approved requisition + locked rubric; its frozenHash ties a
 * listing to exactly that revision. Applications are the candidate's own records — created only
 * for a signed-in shared account, never charged, and never silently overwritten (R-T30).
 */

export interface JobChannel {
  channel: string;
  status: ChannelStatus;
  receiptRef: string | null;
  note: string;
}

export type JobStatus = 'live' | 'closed';

export interface Job {
  id: string;
  product: Product;
  tenantId: string;
  requisitionId: string;
  rubricVersionId: string;
  /** Hash of the frozen requisition + rubric revision this listing advertises. */
  frozenHash: string;
  roleTitle: string;
  summary: string;
  location: string;
  /** How the role is worked: on-site, hybrid or fully remote (§17 L01 base type). */
  workMode: WorkMode;
  contractType: string;
  /** The worker wage/assignment basis that MUST be displayed (§8, §10); the client charge is never shown. */
  advertisedRate: AdvertisedRate | null;
  recruiterCompany: string; // always JNN Workforce Solutions
  status: JobStatus;
  channels: JobChannel[];
  publishedAt: string;
  closedAt: string | null;
  closeReason: string | null;
  version: number;
}

export type ApplicationIntakeMode = 'full' | 'assisted_manual';

export interface Application {
  id: string;
  product: Product;
  tenantId: string;
  jobId: string;
  requisitionId: string;
  subject: string; // the candidate's shared account subject
  membershipId: string;
  stage: ApplicationStage;
  intakeMode: ApplicationIntakeMode;
  /** An accessible/equivalent route was requested (routed to a restricted channel, never scored). */
  accessibilitySupportRequested: boolean;
  noticeVersion: string; // the privacy/purpose notice shown at application (§11)
  /** Short-lived opaque token for the secure document upload in R04; not a credential. */
  uploadTokenRef: string;
  receiptRef: string;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
}
