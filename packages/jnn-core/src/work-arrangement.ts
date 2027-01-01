import { fail, object, onlyKeys, str } from './validate';
import { WORK_ARRANGEMENTS, type WorkArrangement } from './job-search';

/**
 * V6/V7 work arrangement status (§19 JF01/JF02). Every job and placement carries an independent,
 * versioned work arrangement separate from employment route and schedule. The canonical enum is
 * ONSITE | HYBRID | REMOTE only — never a public UNKNOWN/OTHER or a silent ONSITE default. An
 * approved on-site or hybrid role must anchor to a real attendance base (the 30-mile rule runs from
 * the actual primary attendance base, never a home or nearest branch). A truly base-less remote
 * role cannot be approved under the 30-mile policy — it needs a signed lawful alternative or stays
 * in REVIEW.
 */

export const BASE_PURPOSES = ['ATTENDANCE', 'ORGANISATIONAL', 'NONE_APPROVED_ALTERNATIVE'] as const;
export type BasePurpose = (typeof BASE_PURPOSES)[number];
export const ATTENDANCE_CADENCES = ['REGULAR_ONSITE', 'HYBRID_AGREED', 'NO_ROUTINE_ATTENDANCE', 'OCCASIONAL_AGREED'] as const;
export type AttendanceCadence = (typeof ATTENDANCE_CADENCES)[number];
export const LOCAL_POLICY_STATES = ['REQUIRED_30_MILE', 'REVIEW_REQUIRED', 'APPROVED_LAWFUL_ALTERNATIVE', 'NOT_JNN_POLICY'] as const;
export type LocalPolicyState = (typeof LOCAL_POLICY_STATES)[number];
export const WORK_ARRANGEMENT_STATUSES = ['REVIEW_PENDING', 'APPROVED', 'SUPERSEDED'] as const;
export type WorkArrangementStatusState = (typeof WORK_ARRANGEMENT_STATUSES)[number];

export interface WorkArrangementStatus {
  schema_version: 1;
  product_id: 'JNN_R' | 'VERYX';
  work_pattern_ref: string;
  employment_or_job_ref: string;
  actual_employer_ref: string;
  work_arrangement: WorkArrangement;
  base_ref: string | null;
  base_purpose: BasePurpose;
  remote_territory: string | null;
  attendance_cadence: AttendanceCadence;
  legally_approved_local_policy: LocalPolicyState;
  approved_review_ref: string;
  status: WorkArrangementStatusState;
}

const REF = { max: 80, pattern: /^[A-Za-z0-9_-]{1,80}$/ } as const;

export function validateWorkArrangementStatus(input: unknown): WorkArrangementStatus {
  const o = object(input, 'work_arrangement');
  onlyKeys(
    o,
    ['schema_version', 'product_id', 'work_pattern_ref', 'employment_or_job_ref', 'actual_employer_ref', 'work_arrangement', 'base_ref', 'base_purpose', 'remote_territory', 'attendance_cadence', 'legally_approved_local_policy', 'approved_review_ref', 'status'],
    'work_arrangement',
  );
  if (o.schema_version !== 1) fail('work_arrangement.schema_version', 'must be 1');
  if (o.product_id !== 'JNN_R' && o.product_id !== 'VERYX') fail('work_arrangement.product_id', 'must be JNN_R or VERYX');
  const work_pattern_ref = str(o.work_pattern_ref, 'work_arrangement.work_pattern_ref', REF);
  const employment_or_job_ref = str(o.employment_or_job_ref, 'work_arrangement.employment_or_job_ref', REF);
  const actual_employer_ref = str(o.actual_employer_ref, 'work_arrangement.actual_employer_ref', REF);
  if (!WORK_ARRANGEMENTS.includes(o.work_arrangement as WorkArrangement)) fail('work_arrangement.work_arrangement', 'is not an approved arrangement');
  const work_arrangement = o.work_arrangement as WorkArrangement;

  let base_ref: string | null;
  if (o.base_ref === null) base_ref = null;
  else base_ref = str(o.base_ref, 'work_arrangement.base_ref', REF);

  if (!BASE_PURPOSES.includes(o.base_purpose as BasePurpose)) fail('work_arrangement.base_purpose', 'is not an approved base purpose');
  const base_purpose = o.base_purpose as BasePurpose;

  let remote_territory: string | null;
  if (o.remote_territory === null) remote_territory = null;
  else remote_territory = str(o.remote_territory, 'work_arrangement.remote_territory', { max: 80 });

  if (!ATTENDANCE_CADENCES.includes(o.attendance_cadence as AttendanceCadence)) fail('work_arrangement.attendance_cadence', 'is not an approved cadence');
  const attendance_cadence = o.attendance_cadence as AttendanceCadence;
  if (!LOCAL_POLICY_STATES.includes(o.legally_approved_local_policy as LocalPolicyState)) fail('work_arrangement.legally_approved_local_policy', 'is not an approved policy state');
  const legally_approved_local_policy = o.legally_approved_local_policy as LocalPolicyState;
  const approved_review_ref = str(o.approved_review_ref, 'work_arrangement.approved_review_ref', REF);
  if (!WORK_ARRANGEMENT_STATUSES.includes(o.status as WorkArrangementStatusState)) fail('work_arrangement.status', 'is not an approved status');
  const status = o.status as WorkArrangementStatusState;

  // Conditional rules from the shared contract, enforced on an APPROVED record.
  if (status === 'APPROVED') {
    if (legally_approved_local_policy === 'REVIEW_REQUIRED') fail('work_arrangement.legally_approved_local_policy', 'an approved arrangement cannot still be in local-policy review');
    if (work_arrangement === 'ONSITE' || work_arrangement === 'HYBRID') {
      if (base_ref === null) fail('work_arrangement.base_ref', 'an on-site or hybrid role must anchor to an attendance base');
      if (base_purpose !== 'ATTENDANCE') fail('work_arrangement.base_purpose', 'an on-site or hybrid base is an attendance base');
    }
    if (work_arrangement === 'HYBRID' || work_arrangement === 'REMOTE') {
      if (remote_territory === null || remote_territory.length < 1) fail('work_arrangement.remote_territory', 'a hybrid or remote role must state an approved territory');
    }
    if (work_arrangement === 'REMOTE' && base_ref === null) {
      if (base_purpose !== 'NONE_APPROVED_ALTERNATIVE') fail('work_arrangement.base_purpose', 'a base-less remote role uses the no-approved-alternative base purpose');
      if (legally_approved_local_policy !== 'APPROVED_LAWFUL_ALTERNATIVE' && legally_approved_local_policy !== 'NOT_JNN_POLICY') {
        fail('work_arrangement.legally_approved_local_policy', 'a base-less remote role needs a signed lawful alternative or must be out of JNN policy');
      }
    }
    if (legally_approved_local_policy === 'REQUIRED_30_MILE' && base_ref === null) {
      fail('work_arrangement.base_ref', 'the 30-mile rule needs a real attendance/organisational base');
    }
  }

  return {
    schema_version: 1,
    product_id: o.product_id,
    work_pattern_ref,
    employment_or_job_ref,
    actual_employer_ref,
    work_arrangement,
    base_ref,
    base_purpose,
    remote_territory,
    attendance_cadence,
    legally_approved_local_policy,
    approved_review_ref,
    status,
  };
}
