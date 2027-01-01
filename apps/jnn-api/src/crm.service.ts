import { Inject, Injectable } from '@nestjs/common';
import type { Actor } from './auth';
import { JNN_DEPS } from './auth';
import { requireCapability, requireSameTenant } from './access';
import type { JnnDeps } from './deps';
import { assertVersion } from './envelope';
import { forbidden, validation } from './errors';
import { appendAudit } from './ledger';
import type { ClientAccount, CompanyProspect, CreditStatus, Mandate } from './crm-types';
import { PRODUCT } from './types';

/** Normalise a company name for look-alike detection: lower case, collapse punctuation/spacing. */
function normaliseName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(ltd|limited|plc|llp|inc|co|company|group|holdings)\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * CRM: company prospects, client accounts and mandates (R02, §3.1).
 *
 * A look-alike company is flagged for human review, never auto-merged, and a requisition can
 * never be advertised without a real approved client mandate (R-T01). Client contact details
 * are out of scope here — only business records and lawful-basis notes live in CRM.
 */
@Injectable()
export class CrmService {
  constructor(@Inject(JNN_DEPS) private readonly deps: JnnDeps) {}

  async createProspect(actor: Actor, input: { legalName: string; knownAliases: string[]; sourceBasis: string }): Promise<CompanyProspect> {
    requireCapability(actor, 'crm:write');
    const existing = await this.deps.repo.listProspectsByTenant(actor.tenantId);
    const candidateNames = new Set([normaliseName(input.legalName), ...input.knownAliases.map(normaliseName)]);
    const possibleDuplicateOf = existing
      .filter((p) => [p.legalName, ...p.knownAliases].some((n) => candidateNames.has(normaliseName(n))))
      .map((p) => p.id);

    const now = this.deps.clock().toISOString();
    const prospect: CompanyProspect = {
      id: this.deps.newId('prospect'),
      product: PRODUCT,
      tenantId: actor.tenantId,
      legalName: input.legalName,
      knownAliases: input.knownAliases,
      sourceBasis: input.sourceBasis,
      // A look-alike is held for review (R-T01): no automatic merge, no automatic advertising.
      status: possibleDuplicateOf.length > 0 ? 'duplicate_review' : 'new',
      linkedClientId: null,
      possibleDuplicateOf,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };
    await this.deps.repo.createProspect(prospect);
    await appendAudit(this.deps, {
      tenantId: actor.tenantId,
      actorId: actor.membershipId,
      action: 'crm.prospect_created',
      subjectRef: prospect.id,
      detail: { status: prospect.status, possibleDuplicates: possibleDuplicateOf.length },
    });
    return prospect;
  }

  /** Human verification of a prospect (R-T01 "verified organisation mapping"). */
  async verifyProspect(actor: Actor, prospectId: string, expectedVersion?: number): Promise<CompanyProspect> {
    requireCapability(actor, 'crm:write');
    const prospect = requireSameTenant(actor, await this.deps.repo.getProspect(prospectId));
    assertVersion(prospect.version, expectedVersion);
    if (prospect.status === 'rejected') throw validation('A rejected prospect cannot be verified');
    prospect.status = 'verified';
    prospect.updatedAt = this.deps.clock().toISOString();
    prospect.version += 1;
    await this.deps.repo.saveProspect(prospect);
    await appendAudit(this.deps, { tenantId: actor.tenantId, actorId: actor.membershipId, action: 'crm.prospect_verified', subjectRef: prospect.id });
    return prospect;
  }

  /** Create a client account, optionally from a verified prospect. */
  async createClient(
    actor: Actor,
    input: { legalName: string; prospectId?: string; creditStatus?: CreditStatus },
  ): Promise<ClientAccount> {
    requireCapability(actor, 'crm:write');
    let prospect: CompanyProspect | undefined;
    if (input.prospectId) {
      prospect = requireSameTenant(actor, await this.deps.repo.getProspect(input.prospectId));
      if (prospect.status !== 'verified') throw validation('Prospect must be verified before a client account is created');
    }
    const now = this.deps.clock().toISOString();
    const client: ClientAccount = {
      id: this.deps.newId('client'),
      product: PRODUCT,
      tenantId: actor.tenantId,
      legalName: input.legalName,
      prospectId: prospect?.id ?? null,
      creditStatus: input.creditStatus ?? 'unknown',
      contractStatus: 'none',
      createdAt: now,
      updatedAt: now,
      version: 1,
    };
    await this.deps.repo.createClient(client);
    if (prospect) {
      prospect.linkedClientId = client.id;
      prospect.updatedAt = now;
      prospect.version += 1;
      await this.deps.repo.saveProspect(prospect);
    }
    await appendAudit(this.deps, { tenantId: actor.tenantId, actorId: actor.membershipId, action: 'crm.client_created', subjectRef: client.id });
    return client;
  }

  /** Set a client's credit status (R-T02 credit hold gates placement). */
  async setClientCredit(actor: Actor, clientId: string, creditStatus: CreditStatus, expectedVersion?: number): Promise<ClientAccount> {
    requireCapability(actor, 'crm:write');
    const client = requireSameTenant(actor, await this.deps.repo.getClient(clientId));
    assertVersion(client.version, expectedVersion);
    client.creditStatus = creditStatus;
    client.updatedAt = this.deps.clock().toISOString();
    client.version += 1;
    await this.deps.repo.saveClient(client);
    await appendAudit(this.deps, { tenantId: actor.tenantId, actorId: actor.membershipId, action: 'crm.client_credit_set', subjectRef: client.id, detail: { creditStatus } });
    return client;
  }

  async createMandate(actor: Actor, input: { clientId: string; scope: string }): Promise<Mandate> {
    requireCapability(actor, 'crm:write');
    const client = requireSameTenant(actor, await this.deps.repo.getClient(input.clientId));
    const now = this.deps.clock().toISOString();
    const mandate: Mandate = {
      id: this.deps.newId('mandate'),
      product: PRODUCT,
      tenantId: actor.tenantId,
      clientId: client.id,
      scope: input.scope,
      status: 'proposed',
      approvedBy: null,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };
    await this.deps.repo.createMandate(mandate);
    await appendAudit(this.deps, { tenantId: actor.tenantId, actorId: actor.membershipId, action: 'crm.mandate_proposed', subjectRef: mandate.id });
    return mandate;
  }

  /** Approve a mandate (A2 commercial approval): requires requisition-approval authority. */
  async approveMandate(actor: Actor, mandateId: string, expectedVersion?: number): Promise<Mandate> {
    requireCapability(actor, 'requisition:approve');
    const mandate = requireSameTenant(actor, await this.deps.repo.getMandate(mandateId));
    assertVersion(mandate.version, expectedVersion);
    if (mandate.status === 'withdrawn' || mandate.status === 'expired') throw validation(`A ${mandate.status} mandate cannot be approved`);
    mandate.status = 'approved';
    mandate.approvedBy = actor.membershipId;
    mandate.updatedAt = this.deps.clock().toISOString();
    mandate.version += 1;
    await this.deps.repo.saveMandate(mandate);
    await appendAudit(this.deps, { tenantId: actor.tenantId, actorId: actor.membershipId, action: 'crm.mandate_approved', subjectRef: mandate.id });
    return mandate;
  }

  async listProspects(actor: Actor): Promise<CompanyProspect[]> {
    requireCapability(actor, 'crm:write');
    return this.deps.repo.listProspectsByTenant(actor.tenantId);
  }

  async getClientInTenant(actor: Actor, clientId: string): Promise<ClientAccount> {
    if (!actor.tenantId) throw forbidden();
    return requireSameTenant(actor, await this.deps.repo.getClient(clientId));
  }
}
