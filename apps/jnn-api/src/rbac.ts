/**
 * Roles and access rules for JNN-R (annex §8: RBAC + ABAC).
 *
 * RBAC decides what a role may do; ABAC narrows it to the actor's tenant and to records the
 * actor owns or is authorised to see. Authorisation is ALWAYS derived server-side from the
 * stored product membership — never from a self-reported token claim (R32). No role has
 * payroll access; that lives with the actual employer, outside JNN-R entirely.
 */
export const JNN_ROLES = [
  'candidate',
  'recruiter',
  'operations_lead',
  'client_hirer_reviewer',
  'independent_reviewer',
  'auditor',
  'data_protection_lead',
  'service_principal',
] as const;
export type JnnRole = (typeof JNN_ROLES)[number];

export function isJnnRole(value: unknown): value is JnnRole {
  return typeof value === 'string' && (JNN_ROLES as readonly string[]).includes(value);
}

/** Staff roles must complete MFA before they hold an active session (R32, annex §8). */
export const STAFF_ROLES: readonly JnnRole[] = ['recruiter', 'operations_lead', 'independent_reviewer', 'auditor', 'data_protection_lead'];

/** Roles that may only be created by invitation — a candidate can never self-provision them (R31, R-T25). */
export const INVITE_ONLY_ROLES: readonly JnnRole[] = [...STAFF_ROLES, 'client_hirer_reviewer'];

export function isStaffRole(role: JnnRole): boolean {
  return STAFF_ROLES.includes(role);
}

export function requiresInvitation(role: JnnRole): boolean {
  return INVITE_ONLY_ROLES.includes(role);
}

/**
 * Coarse capabilities, extended by later slices. A capability answers "may this role perform
 * this class of action at all", before ABAC checks tenant and ownership. Deny by default:
 * anything not listed is not permitted.
 */
export type Capability =
  | 'crm:write'
  | 'requisition:write'
  | 'requisition:approve'
  | 'rubric:approve'
  | 'job:publish'
  | 'application:read_evidence'
  | 'assessment:moderate'
  | 'blueprint:approve'
  | 'test:author'
  | 'test:approve'
  | 'test:assign'
  | 'mark:auto'
  | 'assessment:build'
  | 'review:decide'
  | 'interview:authorise'
  | 'offer:approve'
  | 'placement:approve'
  | 'privacy:handle'
  | 'comms:send'
  | 'local:policy'
  | 'local:verify'
  | 'integrity:review'
  | 'permanent:manage'
  | 'finance:manage'
  | 'publication:manage'
  | 'audit:read'
  | 'candidate:self';

const CAPABILITIES: Record<JnnRole, readonly Capability[]> = {
  candidate: ['candidate:self'],
  recruiter: [
    'crm:write',
    'requisition:write',
    'application:read_evidence',
    'assessment:moderate',
    'test:author',
    'test:assign',
    'mark:auto',
    'review:decide',
    'interview:authorise',
    'comms:send',
    'permanent:manage',
    'publication:manage',
  ],
  operations_lead: [
    'crm:write',
    'requisition:write',
    'requisition:approve',
    'rubric:approve',
    'job:publish',
    'application:read_evidence',
    'assessment:moderate',
    'blueprint:approve',
    'test:author',
    'test:approve',
    'test:assign',
    'mark:auto',
    'assessment:build',
    'review:decide',
    'interview:authorise',
    'offer:approve',
    'placement:approve',
    'comms:send',
    'local:policy',
    'local:verify',
    'integrity:review',
    'permanent:manage',
    'finance:manage',
    'publication:manage',
    'audit:read',
  ],
  client_hirer_reviewer: [],
  independent_reviewer: ['application:read_evidence', 'assessment:moderate', 'review:decide', 'local:verify', 'integrity:review'],
  auditor: ['audit:read'],
  data_protection_lead: ['privacy:handle', 'local:verify', 'audit:read'],
  // The deterministic Objective Marking Service and the composite assessment builder run as a
  // scoped service principal (§14.6); it proposes/auto-marks but holds no human-review authority.
  service_principal: ['mark:auto', 'assessment:build'],
};

export function roleHasCapability(role: JnnRole, capability: Capability): boolean {
  return CAPABILITIES[role].includes(capability);
}
