import type { JnnRole } from './rbac';

/**
 * Foundation records (R01). Every entity carries product scope (always JNN_R here), tenant
 * scope, opaque ids, provenance (created actor/time) and, where mutable, a version for
 * optimistic concurrency (§14.6, annex §3). Personal data is NOT stored on these foundation
 * records — only opaque refs and status.
 */
export const PRODUCT = 'JNN_R' as const;
export type Product = typeof PRODUCT;

export type MembershipStatus = 'pending_mfa' | 'active' | 'suspended' | 'revoked';

export interface Tenant {
  id: string;
  name: string; // JNN internal business unit / client-facing recruitment tenant (not personal data)
  createdAt: string;
}

/**
 * A person's membership of the JNN-R product. Binds the shared account subject to a tenant
 * and a role. This is the authoritative source of authorisation — the token never carries it.
 */
export interface ProductMembership {
  id: string;
  product: Product;
  tenantId: string;
  subject: string; // shared account subject (issuer+subject); opaque
  role: JnnRole;
  status: MembershipStatus;
  termsVersion: string | null; // product terms accepted on provisioning (R31)
  noticeVersion: string | null; // privacy/purpose notice version shown
  mfaRequired: boolean;
  mfaSecret: string | null; // staff TOTP secret (never logged); null until enrolled
  invitationId: string | null; // set for invite-only roles
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface Invitation {
  id: string;
  tenantId: string;
  role: JnnRole;
  tokenHash: string; // sha256 of the one-time invite token; the token itself is never stored
  invitedEmailRef: string; // opaque ref / hash, not the address in clear
  used: boolean;
  createdAt: string;
  expiresAt: string;
}

/**
 * A server-side session. The token's jti points here. Revoking a session (logout, suspension,
 * password change upstream) immediately invalidates the token without any token blacklist in
 * the clients (R32 session revocation). MFA state lives here, not in the token.
 *
 * A freshly signed-in subject has no membership bound yet (membershipId null): a "subject
 * session" that can only provision a candidate membership, redeem a staff/client invitation, or
 * select one of the subject's existing memberships. Once bound, the session names a tenant and
 * role. Staff sessions are unusable on protected routes until MFA is satisfied.
 */
export interface Session {
  id: string;
  subject: string;
  membershipId: string | null;
  tenantId: string | null;
  role: JnnRole | null;
  mfaSatisfied: boolean;
  revoked: boolean;
  createdAt: string;
}

/**
 * An idempotency record (§6). Keyed by actor/service + route + tenant + idempotency key; the
 * stored body hash detects a replay with a conflicting body (409). The stored response lets a
 * genuine retry return the same receipt.
 */
export interface IdempotencyRecord {
  scopeKey: string; // actorOrService | route | tenant | idempotencyKey
  bodyHash: string;
  responseJson: string;
  statusCode: number;
  createdAt: string;
}

export interface AuditEntry {
  id: string;
  tenantId: string | null;
  actorId: string | null; // membership id or 'service' or null (public)
  action: string; // verb, e.g. 'membership.provisioned'
  subjectRef: string | null; // opaque id of the affected aggregate
  detail: Record<string, string | number | boolean | null>; // opaque fields only, no personal data
  at: string;
}

/**
 * A transactional-outbox event (§6, §14.6). Written in the same logical step as the state
 * change. A relay would deliver it at-least-once to the common comms gateway / event bus;
 * here it is just recorded. Payloads carry opaque ids only — no raw CV, answers or notes.
 */
export interface OutboxEvent {
  id: string;
  tenantId: string;
  type: string; // e.g. 'ApplicationSubmitted.v1'
  aggregateId: string;
  aggregateVersion: number;
  occurredAt: string;
  correlationId: string;
  causationId: string | null;
  data: Record<string, string | number | boolean | null>;
  deliveredAt: string | null;
}
