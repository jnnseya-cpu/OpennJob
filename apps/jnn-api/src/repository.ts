import type { AuditEntry, IdempotencyRecord, Invitation, OutboxEvent, ProductMembership, Session, Tenant } from './types';

/**
 * Persistence seam for JNN-R. The sandbox uses an in-memory implementation; a PostgreSQL
 * implementation (separate logical database/schema/principal from OpennJob, per §15.3) follows
 * the same interface. All personal-data access is scoped by tenant here and by ownership in the
 * services above (annex §3). This interface is extended by later vertical slices.
 */
export interface JnnRepository {
  // Tenants
  createTenant(tenant: Tenant): Promise<void>;
  getTenant(id: string): Promise<Tenant | undefined>;

  // Memberships
  createMembership(membership: ProductMembership): Promise<void>;
  getMembership(id: string): Promise<ProductMembership | undefined>;
  findMembership(subject: string, tenantId: string): Promise<ProductMembership | undefined>;
  findMembershipsBySubject(subject: string): Promise<ProductMembership[]>;
  saveMembership(membership: ProductMembership): Promise<void>;

  // Invitations
  createInvitation(invitation: Invitation): Promise<void>;
  getInvitationByTokenHash(tokenHash: string): Promise<Invitation | undefined>;
  saveInvitation(invitation: Invitation): Promise<void>;

  // Sessions
  createSession(session: Session): Promise<void>;
  getSession(id: string): Promise<Session | undefined>;
  saveSession(session: Session): Promise<void>;
  revokeSessionsForSubject(subject: string): Promise<number>;

  // Idempotency
  getIdempotency(scopeKey: string): Promise<IdempotencyRecord | undefined>;
  putIdempotency(record: IdempotencyRecord): Promise<void>;

  // Audit
  appendAudit(entry: AuditEntry): Promise<void>;
  listAudit(tenantId: string | null): Promise<AuditEntry[]>;

  // Outbox
  appendOutbox(event: OutboxEvent): Promise<void>;
  listOutbox(tenantId: string): Promise<OutboxEvent[]>;
}

const clone = <T>(value: T): T => structuredClone(value);

/** In-memory JNN-R persistence. One instance per test / sandbox process. */
export class InMemoryJnnRepository implements JnnRepository {
  private readonly tenants = new Map<string, Tenant>();
  private readonly memberships = new Map<string, ProductMembership>();
  private readonly invitations = new Map<string, Invitation>();
  private readonly sessions = new Map<string, Session>();
  private readonly idempotency = new Map<string, IdempotencyRecord>();
  private readonly audit: AuditEntry[] = [];
  private readonly outbox: OutboxEvent[] = [];

  createTenant(tenant: Tenant): Promise<void> {
    this.tenants.set(tenant.id, clone(tenant));
    return Promise.resolve();
  }
  getTenant(id: string): Promise<Tenant | undefined> {
    const t = this.tenants.get(id);
    return Promise.resolve(t ? clone(t) : undefined);
  }

  createMembership(membership: ProductMembership): Promise<void> {
    this.memberships.set(membership.id, clone(membership));
    return Promise.resolve();
  }
  getMembership(id: string): Promise<ProductMembership | undefined> {
    const m = this.memberships.get(id);
    return Promise.resolve(m ? clone(m) : undefined);
  }
  findMembership(subject: string, tenantId: string): Promise<ProductMembership | undefined> {
    for (const m of this.memberships.values()) {
      if (m.subject === subject && m.tenantId === tenantId) return Promise.resolve(clone(m));
    }
    return Promise.resolve(undefined);
  }
  findMembershipsBySubject(subject: string): Promise<ProductMembership[]> {
    const out: ProductMembership[] = [];
    for (const m of this.memberships.values()) if (m.subject === subject) out.push(clone(m));
    return Promise.resolve(out);
  }
  saveMembership(membership: ProductMembership): Promise<void> {
    this.memberships.set(membership.id, clone(membership));
    return Promise.resolve();
  }

  createInvitation(invitation: Invitation): Promise<void> {
    this.invitations.set(invitation.id, clone(invitation));
    return Promise.resolve();
  }
  getInvitationByTokenHash(tokenHash: string): Promise<Invitation | undefined> {
    for (const i of this.invitations.values()) if (i.tokenHash === tokenHash) return Promise.resolve(clone(i));
    return Promise.resolve(undefined);
  }
  saveInvitation(invitation: Invitation): Promise<void> {
    this.invitations.set(invitation.id, clone(invitation));
    return Promise.resolve();
  }

  createSession(session: Session): Promise<void> {
    this.sessions.set(session.id, clone(session));
    return Promise.resolve();
  }
  getSession(id: string): Promise<Session | undefined> {
    const s = this.sessions.get(id);
    return Promise.resolve(s ? clone(s) : undefined);
  }
  saveSession(session: Session): Promise<void> {
    this.sessions.set(session.id, clone(session));
    return Promise.resolve();
  }
  revokeSessionsForSubject(subject: string): Promise<number> {
    let n = 0;
    for (const s of this.sessions.values()) {
      if (s.subject === subject && !s.revoked) {
        s.revoked = true;
        n += 1;
      }
    }
    return Promise.resolve(n);
  }

  getIdempotency(scopeKey: string): Promise<IdempotencyRecord | undefined> {
    const r = this.idempotency.get(scopeKey);
    return Promise.resolve(r ? clone(r) : undefined);
  }
  putIdempotency(record: IdempotencyRecord): Promise<void> {
    this.idempotency.set(record.scopeKey, clone(record));
    return Promise.resolve();
  }

  appendAudit(entry: AuditEntry): Promise<void> {
    this.audit.push(clone(entry));
    return Promise.resolve();
  }
  listAudit(tenantId: string | null): Promise<AuditEntry[]> {
    return Promise.resolve(this.audit.filter((a) => tenantId === null || a.tenantId === tenantId).map(clone));
  }

  appendOutbox(event: OutboxEvent): Promise<void> {
    this.outbox.push(clone(event));
    return Promise.resolve();
  }
  listOutbox(tenantId: string): Promise<OutboxEvent[]> {
    return Promise.resolve(this.outbox.filter((e) => e.tenantId === tenantId).map(clone));
  }
}
