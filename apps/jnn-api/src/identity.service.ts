import { Inject, Injectable } from '@nestjs/common';
import { JNN_DEPS } from './auth';
import type { JnnDeps } from './deps';
import { sha256 } from './envelope';
import { disabled, forbidden, notFound, validation } from './errors';
import { appendAudit, appendOutbox } from './ledger';
import { isStaffRole, requiresInvitation, type JnnRole } from './rbac';
import { newTotpSecret, otpauthUri, verifyTotp } from './totp';
import type { ProductMembership, Session } from './types';
import { PRODUCT } from './types';

export interface SignInResult {
  token: string;
  expiresAt: string;
  realm: 'sandbox' | 'live';
  subject: string;
  /** A labelled note so no client ever mistakes the sandbox realm for a live product (§14.2). */
  notice: string;
  memberships: { id: string; tenantId: string; role: JnnRole; status: string }[];
}

export interface MembershipView {
  id: string;
  tenantId: string;
  role: JnnRole;
  status: string;
  termsVersion: string | null;
  noticeVersion: string | null;
}

/**
 * The JNN-R identity realm (R31–R32). JNN never stores passwords: it delegates the credential
 * check to the shared account issuer and then manages its OWN product membership, session and
 * MFA. There is NO billing anywhere in this flow (R35/R-T27): provisioning a membership never
 * reads a wallet, never debits a credit and never gates on payment.
 */
@Injectable()
export class IdentityService {
  constructor(@Inject(JNN_DEPS) private readonly deps: JnnDeps) {}

  private membershipView(m: ProductMembership): MembershipView {
    return { id: m.id, tenantId: m.tenantId, role: m.role, status: m.status, termsVersion: m.termsVersion, noticeVersion: m.noticeVersion };
  }

  /** Step 1: authenticate the shared account and open a subject-only session. */
  async signIn(email: string, secret: string): Promise<SignInResult> {
    if (!this.deps.config.enabled) throw disabled('JNN-R is not enabled in this environment.');
    if (!this.deps.sharedIdentity.connected) {
      throw disabled('Sign-in is not available: no shared identity issuer is connected (sandbox live sign-up disabled).');
    }
    const shared = await this.deps.sharedIdentity.authenticate(email, secret);
    // Uniform failure: reveal nothing about whether the account exists (R-T25 non-enumerating).
    if (!shared) throw forbidden('Sign-in failed');
    // Verified e-mail is required before an active candidate/staff account (R31).
    if (!shared.emailVerified) throw forbidden('Please verify your e-mail on your account before using JNN Workforce Solutions.');

    const session: Session = {
      id: this.deps.newId('sess'),
      subject: shared.subject,
      membershipId: null,
      tenantId: null,
      role: null,
      mfaSatisfied: false,
      revoked: false,
      createdAt: this.deps.clock().toISOString(),
    };
    await this.deps.repo.createSession(session);
    const minted = this.deps.issuer.mint(shared.subject, session.id);
    const memberships = await this.deps.repo.findMembershipsBySubject(shared.subject);
    await appendAudit(this.deps, { tenantId: null, actorId: null, action: 'identity.signed_in', subjectRef: session.id });
    return {
      token: minted.token,
      expiresAt: minted.expiresAt,
      realm: this.deps.config.realm,
      subject: shared.subject,
      notice: 'Sandbox realm — not a live product. Tokens and accounts are for testing only.',
      memberships: memberships.map((m) => ({ id: m.id, tenantId: m.tenantId, role: m.role, status: m.status })),
    };
  }

  /** Resolve the subject session named by a bearer token; used by binding routes that run before a membership exists. */
  async requireSubjectSession(authHeader: string | undefined): Promise<Session> {
    const raw = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
    if (!raw) throw forbidden('Authentication required');
    let claims;
    try {
      claims = this.deps.issuer.verify(raw);
    } catch {
      throw forbidden('Authentication required');
    }
    const session = await this.deps.repo.getSession(claims.sid);
    if (!session || session.revoked || session.subject !== claims.sub) throw forbidden('Authentication required');
    return session;
  }

  /** Bind the session to one of the subject's existing active memberships (returning user). */
  async select(session: Session, membershipId: string): Promise<MembershipView> {
    const m = await this.deps.repo.getMembership(membershipId);
    if (!m || m.subject !== session.subject) throw notFound('Membership not found');
    if (m.status !== 'active') throw forbidden('Membership is not active');
    session.membershipId = m.id;
    session.tenantId = m.tenantId;
    session.role = m.role;
    // An existing staff membership still needs MFA satisfied for THIS session.
    session.mfaSatisfied = !isStaffRole(m.role);
    await this.deps.repo.saveSession(session);
    return this.membershipView(m);
  }

  /**
   * Provision (idempotently) a candidate membership on first authenticated application / terms
   * acceptance (R31, §14.7 POST /identity/membership). Candidate is the only self-serve role;
   * staff and client roles require an invitation (R-T25).
   */
  async provisionCandidate(session: Session, tenantId: string, acceptTerms: boolean): Promise<MembershipView> {
    const tenant = await this.deps.repo.getTenant(tenantId);
    if (!tenant) throw notFound('Tenant not found');
    if (!acceptTerms) throw validation('Terms must be accepted to create a candidate membership');

    const existing = await this.deps.repo.findMembership(session.subject, tenantId);
    if (existing) {
      if (existing.role !== 'candidate') throw forbidden('An existing non-candidate membership already exists for this tenant');
      await this.select(session, existing.id);
      return this.membershipView(existing);
    }

    const now = this.deps.clock().toISOString();
    const membership: ProductMembership = {
      id: this.deps.newId('mem'),
      product: PRODUCT,
      tenantId,
      subject: session.subject,
      role: 'candidate',
      status: 'active',
      termsVersion: this.deps.config.termsVersion,
      noticeVersion: this.deps.config.noticeVersion,
      mfaRequired: false,
      mfaSecret: null,
      invitationId: null,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };
    await this.deps.repo.createMembership(membership);
    session.membershipId = membership.id;
    session.tenantId = tenantId;
    session.role = 'candidate';
    session.mfaSatisfied = true;
    await this.deps.repo.saveSession(session);
    await appendAudit(this.deps, { tenantId, actorId: membership.id, action: 'membership.provisioned', subjectRef: membership.id, detail: { role: 'candidate' } });
    await appendOutbox(this.deps, {
      tenantId,
      type: 'CandidateMembershipProvisioned.v1',
      aggregateId: membership.id,
      aggregateVersion: 1,
      correlationId: session.id,
      data: { role: 'candidate' },
    });
    return this.membershipView(membership);
  }

  /** Redeem a one-time staff/client invitation (R-T25): invite-only roles, created server-side. */
  async redeemInvitation(session: Session, token: string): Promise<MembershipView> {
    const invite = await this.deps.repo.getInvitationByTokenHash(sha256(token));
    if (!invite) throw notFound('Invitation not found');
    if (invite.used) throw forbidden('Invitation already used');
    if (this.deps.clock().toISOString() > invite.expiresAt) throw forbidden('Invitation has expired');
    if (!requiresInvitation(invite.role)) throw validation('This role is not invite-based');

    const now = this.deps.clock().toISOString();
    const staff = isStaffRole(invite.role);
    const membership: ProductMembership = {
      id: this.deps.newId('mem'),
      product: PRODUCT,
      tenantId: invite.tenantId,
      subject: session.subject,
      role: invite.role,
      status: staff ? 'pending_mfa' : 'active',
      termsVersion: this.deps.config.termsVersion,
      noticeVersion: this.deps.config.noticeVersion,
      mfaRequired: staff,
      mfaSecret: null,
      invitationId: invite.id,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };
    await this.deps.repo.createMembership(membership);
    invite.used = true;
    await this.deps.repo.saveInvitation(invite);
    session.membershipId = membership.id;
    session.tenantId = membership.tenantId;
    session.role = membership.role;
    session.mfaSatisfied = !staff;
    await this.deps.repo.saveSession(session);
    await appendAudit(this.deps, { tenantId: invite.tenantId, actorId: membership.id, action: 'membership.invited', subjectRef: membership.id, detail: { role: invite.role } });
    return this.membershipView(membership);
  }

  /** Staff MFA enrolment: returns a fresh secret to add to an authenticator app. */
  async mfaEnroll(session: Session): Promise<{ secret: string; otpauthUri: string }> {
    const m = await this.loadBoundStaffMembership(session);
    const secret = newTotpSecret();
    m.mfaSecret = secret;
    m.updatedAt = this.deps.clock().toISOString();
    m.version += 1;
    await this.deps.repo.saveMembership(m);
    return { secret, otpauthUri: otpauthUri(secret, m.id) };
  }

  /** Staff MFA verification: activates the membership and marks the session MFA-satisfied. */
  async mfaVerify(session: Session, code: string): Promise<MembershipView> {
    const m = await this.loadBoundStaffMembership(session);
    if (!m.mfaSecret) throw validation('Enrol MFA before verifying');
    if (!verifyTotp(m.mfaSecret, code, this.deps.clock())) throw forbidden('Incorrect code');
    m.status = 'active';
    m.updatedAt = this.deps.clock().toISOString();
    m.version += 1;
    await this.deps.repo.saveMembership(m);
    session.mfaSatisfied = true;
    await this.deps.repo.saveSession(session);
    await appendAudit(this.deps, { tenantId: m.tenantId, actorId: m.id, action: 'identity.mfa_verified', subjectRef: m.id });
    return this.membershipView(m);
  }

  /** The membership view for a bound actor. */
  async membershipById(id: string): Promise<MembershipView> {
    const m = await this.deps.repo.getMembership(id);
    if (!m) throw notFound('Membership not found');
    return this.membershipView(m);
  }

  /** Revoke every session for a subject (logout-everywhere, suspension, upstream password change). */
  async revokeAllSessions(subject: string): Promise<number> {
    return this.deps.repo.revokeSessionsForSubject(subject);
  }

  private async loadBoundStaffMembership(session: Session): Promise<ProductMembership> {
    if (!session.membershipId) throw forbidden('No membership bound to this session');
    const m = await this.deps.repo.getMembership(session.membershipId);
    if (!m || m.subject !== session.subject) throw notFound('Membership not found');
    if (!isStaffRole(m.role)) throw validation('MFA applies to staff memberships only');
    return m;
  }
}
