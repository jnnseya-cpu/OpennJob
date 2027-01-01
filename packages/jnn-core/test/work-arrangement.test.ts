import { describe, expect, it } from 'vitest';
import { validateWorkArrangementStatus } from '../src/work-arrangement';
import fixture from './fixtures/work_arrangement_status.json';

const fx = fixture as unknown as Record<string, unknown>[];

const onsite = {
  schema_version: 1, product_id: 'JNN_R', work_pattern_ref: 'p1', employment_or_job_ref: 'job', actual_employer_ref: 'emp',
  work_arrangement: 'ONSITE', base_ref: 'base-a', base_purpose: 'ATTENDANCE', remote_territory: null, attendance_cadence: 'REGULAR_ONSITE',
  legally_approved_local_policy: 'REQUIRED_30_MILE', approved_review_ref: 'rev', status: 'APPROVED',
};

describe('V6/V7 work arrangement status (§19 JF01/JF02)', () => {
  it('accepts every reference fixture', () => {
    for (const w of fx) expect(() => validateWorkArrangementStatus(w)).not.toThrow();
  });

  it('requires an attendance base for an approved on-site or hybrid role', () => {
    expect(() => validateWorkArrangementStatus({ ...onsite, base_ref: null })).toThrow();
    expect(() => validateWorkArrangementStatus({ ...onsite, work_arrangement: 'HYBRID', remote_territory: 'GB', base_ref: null })).toThrow();
  });

  it('requires a territory for an approved hybrid or remote role', () => {
    expect(() => validateWorkArrangementStatus({ ...onsite, work_arrangement: 'HYBRID', attendance_cadence: 'HYBRID_AGREED', remote_territory: null })).toThrow();
  });

  it('a base-less approved remote role needs a signed lawful alternative, not the 30-mile rule', () => {
    const remoteNoBase = {
      ...onsite, work_arrangement: 'REMOTE', base_ref: null, base_purpose: 'NONE_APPROVED_ALTERNATIVE',
      remote_territory: 'GB', attendance_cadence: 'NO_ROUTINE_ATTENDANCE', legally_approved_local_policy: 'APPROVED_LAWFUL_ALTERNATIVE',
    };
    expect(validateWorkArrangementStatus(remoteNoBase).work_arrangement).toBe('REMOTE');
    // The 30-mile rule cannot apply with no base.
    expect(() => validateWorkArrangementStatus({ ...remoteNoBase, legally_approved_local_policy: 'REQUIRED_30_MILE' })).toThrow();
  });

  it('an approved arrangement cannot still be in local-policy review, and rejects unknown fields', () => {
    expect(() => validateWorkArrangementStatus({ ...onsite, legally_approved_local_policy: 'REVIEW_REQUIRED' })).toThrow();
    expect(() => validateWorkArrangementStatus({ ...onsite, candidate_home: 'LS1' })).toThrow();
  });
});
