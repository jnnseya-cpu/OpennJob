import type { CriterionSection, CriterionStatus, SourceRef } from '@jnn/core';
import type { Product } from './types';

/**
 * Test Studio, assessment delivery and marking (R04, §14.4). Items, forms, assignments, attempts
 * and marks. Safety rules encoded here:
 *  - An answer key lives ONLY on the server ItemVersion; it never enters a candidate attempt view
 *    or any model context (R-T33).
 *  - A form is frozen and hashed at approval; an attempt is pinned to that exact form hash + seed,
 *    and responses are immutable revisions (R-T31/R-T32).
 *  - Objective items are graded deterministically server-side against the frozen key; an open
 *    response is proposed by an agent and left PENDING_MARK for a human (R-T36). UNKNOWN is never
 *    scored zero; a zero band is only a reviewed, objectively-incorrect answer.
 */

export type ItemType =
  | 'OBJECTIVE_SINGLE'
  | 'OBJECTIVE_MULTI'
  | 'NUMERIC'
  | 'SHORT_TEXT'
  | 'WORK_SAMPLE'
  | 'SCENARIO_SJT'
  | 'BEHAVIOURAL_STAR'
  | 'MANUAL_OBSERVATION';

/** Objective item types are machine-gradable; the rest need a human mark. */
export const OBJECTIVE_ITEM_TYPES: readonly ItemType[] = ['OBJECTIVE_SINGLE', 'OBJECTIVE_MULTI', 'NUMERIC'];

export type ItemStatus = 'draft' | 'approved' | 'retired';

export interface ItemOption {
  id: string;
  label: string;
}

/** The server-only answer key. Never serialised into a candidate or model payload. */
export interface AnswerKey {
  /** For OBJECTIVE_SINGLE/MULTI: the correct option id(s). */
  correctOptionIds?: string[];
  /** For NUMERIC: the approved value and tolerance. */
  numericValue?: number;
  numericTolerance?: number;
}

export interface ItemVersion {
  id: string;
  product: Product;
  tenantId: string;
  requisitionId: string;
  criterionId: string; // the blueprint criterion this item evidences
  type: ItemType;
  prompt: string;
  options: ItemOption[];
  /** Restricted: server-only. */
  answerKey: AnswerKey | null;
  /** 0–4 anchor descriptions for an open response (marking guidance for the human/agent). */
  anchors: string[];
  equivalenceGroup: string | null;
  accessibleVariantOf: string | null;
  author: string;
  status: ItemStatus;
  effectiveFrom: string | null;
  version: number;
}

export type FormStatus = 'draft' | 'approved' | 'retired';

export interface TestFormVersion {
  id: string;
  product: Product;
  tenantId: string;
  requisitionId: string;
  rubricVersionId: string;
  itemIds: string[]; // frozen set, in presentation order
  status: FormStatus;
  /** sha256 over the frozen item set + policy, set at approval. */
  lockedHash: string | null;
  durationMinutes: number | null;
  attemptLimit: number;
  allowResume: boolean;
  accommodationsNote: string | null;
  approvedBy: string | null;
  version: number;
}

export type AssignmentStatus = 'assigned' | 'in_progress' | 'submitted' | 'expired';

export interface TestAssignment {
  id: string;
  product: Product;
  tenantId: string;
  applicationId: string;
  formVersionId: string;
  formHash: string;
  /** Deterministic server-side seed for question order; stable across resume. */
  seed: string;
  status: AssignmentStatus;
  dueAt: string | null;
  accommodationCaseId: string | null;
  attemptLimit: number;
  version: number;
}

export interface ResponseRevision {
  itemId: string;
  value: string; // candidate answer (option id, number, or text); never a key
  revision: number;
  at: string;
}

export type AttemptStatus = 'in_progress' | 'paused' | 'submitted';

export interface Attempt {
  id: string;
  product: Product;
  tenantId: string;
  assignmentId: string;
  applicationId: string;
  formVersionId: string;
  formHash: string;
  seed: string;
  status: AttemptStatus;
  responses: ResponseRevision[]; // immutable append log
  submittedHash: string | null;
  submittedAt: string | null;
  version: number;
}

export type MarkMethod = 'objective_auto' | 'agent_proposed' | 'human';

/**
 * A mark for ONE blueprint criterion on an application. Immutable: a human amendment appends a new
 * record that supersedes the prior one (R-T39, no silent mutation). Band is only set when ASSESSED.
 */
export interface CriterionMarkRecord {
  id: string;
  product: Product;
  tenantId: string;
  applicationId: string;
  criterionId: string;
  section: CriterionSection;
  status: CriterionStatus;
  band: number | null;
  method: MarkMethod;
  sourceRefs: SourceRef[];
  reason: string | null;
  supersedes: string | null;
  createdAt: string;
  createdBy: string;
}
