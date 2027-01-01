import { Inject, Injectable } from '@nestjs/common';
import type { Actor } from './auth';
import { JNN_DEPS } from './auth';
import { requireCapability, requireSameTenant } from './access';
import type { JnnDeps } from './deps';
import { assertVersion, sha256 } from './envelope';
import { validation } from './errors';
import { appendAudit, appendOutbox } from './ledger';
import type {
  AdRevision,
  AdvertisedRate,
  PayBasis,
  QuoteRequest,
  Requisition,
  RequisitionGates,
} from './crm-types';
import { PRODUCT } from './types';

export interface CreateRequisitionInput {
  clientId: string;
  roleTitle: string;
  hours: string;
  startDate?: string | null;
  endDate?: string | null;
  requirements: string[];
  payBasis: PayBasis;
  advertisedRate?: AdvertisedRate | null;
  source: string;
}

/**
 * Requisitions, rate quotes and advert revisions (R02, §3.1, R-T02).
 *
 * A requisition cannot be approved for publishing until every gate clears: an approved client
 * mandate, an approved and unexpired rate quote, an approved locked rubric, an unambiguous
 * disclosed worker pay basis, and no client credit hold. Until then nothing is promised to
 * anyone — the requisition just sits in `gated` and the blocking gate is reported.
 */
@Injectable()
export class RequisitionService {
  constructor(@Inject(JNN_DEPS) private readonly deps: JnnDeps) {}

  private payBasisClear(payBasis: PayBasis, rate: AdvertisedRate | null): boolean {
    return payBasis !== 'unspecified' && rate !== null && rate.min > 0 && rate.max >= rate.min;
  }

  /** Recompute the gates from the current mandate, quotes, rubrics and client credit. */
  private async recomputeGates(requisition: Requisition): Promise<RequisitionGates> {
    const mandate = requisition.mandateId ? await this.deps.repo.getMandate(requisition.mandateId) : undefined;
    const client = await this.deps.repo.getClient(requisition.clientId);
    const quotes = await this.deps.repo.listQuotesByRequisition(requisition.id);
    const rubrics = await this.deps.repo.listRubricsByRequisition(requisition.id);
    const now = this.deps.clock().toISOString();
    const approvedQuote = quotes.find((q) => q.status === 'approved' && (q.validUntil === null || q.validUntil >= now));
    return {
      mandateApproved: mandate?.status === 'approved',
      quoteApproved: approvedQuote !== undefined,
      rubricApproved: rubrics.some((r) => r.status === 'approved'),
      payBasisClear: this.payBasisClear(requisition.payBasis, requisition.advertisedRate),
      clientCreditOk: client !== undefined && client.creditStatus !== 'hold',
    };
  }

  private async refresh(requisition: Requisition): Promise<Requisition> {
    requisition.gates = await this.recomputeGates(requisition);
    if (requisition.status === 'draft' || requisition.status === 'gated') {
      requisition.status = Object.values(requisition.gates).every(Boolean) ? 'gated' : 'draft';
      // 'gated' here means "all gates met, awaiting the explicit human approve"; not yet approved.
    }
    requisition.updatedAt = this.deps.clock().toISOString();
    requisition.version += 1;
    await this.deps.repo.saveRequisition(requisition);
    return requisition;
  }

  async createRequisition(actor: Actor, input: CreateRequisitionInput): Promise<Requisition> {
    requireCapability(actor, 'requisition:write');
    const client = requireSameTenant(actor, await this.deps.repo.getClient(input.clientId));
    const mandates = await this.deps.repo.listMandatesByClient(client.id);
    const approvedMandate = mandates.find((m) => m.status === 'approved');

    const now = this.deps.clock().toISOString();
    const requisition: Requisition = {
      id: this.deps.newId('req'),
      product: PRODUCT,
      tenantId: actor.tenantId,
      clientId: client.id,
      mandateId: approvedMandate?.id ?? null,
      roleTitle: input.roleTitle,
      hours: input.hours,
      startDate: input.startDate ?? null,
      endDate: input.endDate ?? null,
      requirements: input.requirements,
      payBasis: input.payBasis,
      advertisedRate: input.advertisedRate ?? null,
      source: input.source,
      status: 'draft',
      gates: { mandateApproved: false, quoteApproved: false, rubricApproved: false, payBasisClear: false, clientCreditOk: false },
      quoteRequestId: null,
      rubricVersionId: null,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };
    requisition.gates = await this.recomputeGates(requisition);
    await this.deps.repo.createRequisition(requisition);
    await appendAudit(this.deps, { tenantId: actor.tenantId, actorId: actor.membershipId, action: 'requisition.created', subjectRef: requisition.id });
    return requisition;
  }

  async getRequisition(actor: Actor, requisitionId: string): Promise<Requisition> {
    requireCapability(actor, 'requisition:write');
    const requisition = requireSameTenant(actor, await this.deps.repo.getRequisition(requisitionId));
    requisition.gates = await this.recomputeGates(requisition);
    return requisition;
  }

  async attachMandate(actor: Actor, requisitionId: string, mandateId: string): Promise<Requisition> {
    requireCapability(actor, 'requisition:write');
    const requisition = requireSameTenant(actor, await this.deps.repo.getRequisition(requisitionId));
    const mandate = requireSameTenant(actor, await this.deps.repo.getMandate(mandateId));
    if (mandate.clientId !== requisition.clientId) throw validation('Mandate belongs to a different client');
    requisition.mandateId = mandate.id;
    return this.refresh(requisition);
  }

  async createQuoteRequest(
    actor: Actor,
    requisitionId: string,
    input: { route: string; rateInputs: string; externalQuoteReference?: string | null },
  ): Promise<QuoteRequest> {
    requireCapability(actor, 'requisition:write');
    const requisition = requireSameTenant(actor, await this.deps.repo.getRequisition(requisitionId));
    const now = this.deps.clock().toISOString();
    const quote: QuoteRequest = {
      id: this.deps.newId('quote'),
      product: PRODUCT,
      tenantId: actor.tenantId,
      requisitionId: requisition.id,
      clientId: requisition.clientId,
      route: input.route,
      rateInputs: input.rateInputs,
      status: 'requested',
      localApprovalRef: `LRA-${this.deps.newId('quote').slice(6, 14).toUpperCase()}`,
      externalQuoteReference: input.externalQuoteReference ?? null,
      approvedRate: null,
      validUntil: null,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };
    await this.deps.repo.createQuote(quote);
    requisition.quoteRequestId = quote.id;
    await this.refresh(requisition);
    await appendAudit(this.deps, { tenantId: actor.tenantId, actorId: actor.membershipId, action: 'requisition.quote_requested', subjectRef: quote.id });
    return quote;
  }

  /** Approve a local rate quote (A2). No live external system is involved; any external ref is recorded only. */
  async approveQuote(
    actor: Actor,
    quoteId: string,
    input: { approvedRate: AdvertisedRate; validUntil: string },
    expectedVersion?: number,
  ): Promise<QuoteRequest> {
    requireCapability(actor, 'requisition:approve');
    const quote = requireSameTenant(actor, await this.deps.repo.getQuote(quoteId));
    assertVersion(quote.version, expectedVersion);
    quote.status = 'approved';
    quote.approvedRate = input.approvedRate;
    quote.validUntil = input.validUntil;
    quote.updatedAt = this.deps.clock().toISOString();
    quote.version += 1;
    await this.deps.repo.saveQuote(quote);
    const requisition = await this.deps.repo.getRequisition(quote.requisitionId);
    if (requisition) await this.refresh(requisition);
    await appendAudit(this.deps, { tenantId: actor.tenantId, actorId: actor.membershipId, action: 'requisition.quote_approved', subjectRef: quote.id });
    return quote;
  }

  /**
   * Approve a requisition for publishing. Refused (422) unless every gate clears; the blocking
   * gates are returned so the operator can refresh the quote, approve the mandate, clear the
   * credit hold or disclose the pay basis (R-T02). No promise is made to anyone before this.
   */
  async approveRequisition(actor: Actor, requisitionId: string, expectedVersion?: number): Promise<Requisition> {
    requireCapability(actor, 'requisition:approve');
    const requisition = requireSameTenant(actor, await this.deps.repo.getRequisition(requisitionId));
    assertVersion(requisition.version, expectedVersion);
    const gates = await this.recomputeGates(requisition);
    requisition.gates = gates;
    const blocking = Object.entries(gates)
      .filter(([, ok]) => !ok)
      .map(([name]) => name);
    if (blocking.length > 0) {
      await this.deps.repo.saveRequisition(requisition);
      throw validation('Requisition cannot be approved: gates not met', blocking.map((g) => ({ field: g, message: 'gate not met' })));
    }
    // Pin the approved rubric so later assessment uses the locked version.
    const rubrics = await this.deps.repo.listRubricsByRequisition(requisition.id);
    const approvedRubric = rubrics.find((r) => r.status === 'approved');
    requisition.rubricVersionId = approvedRubric?.id ?? requisition.rubricVersionId;
    requisition.status = 'approved';
    requisition.updatedAt = this.deps.clock().toISOString();
    requisition.version += 1;
    await this.deps.repo.saveRequisition(requisition);
    await appendAudit(this.deps, { tenantId: actor.tenantId, actorId: actor.membershipId, action: 'requisition.approved', subjectRef: requisition.id });
    await appendOutbox(this.deps, {
      tenantId: actor.tenantId,
      type: 'RequisitionApproved.v1',
      aggregateId: requisition.id,
      aggregateVersion: requisition.version,
      correlationId: requisition.id,
      data: { clientId: requisition.clientId },
    });
    return requisition;
  }

  async createAdRevision(
    actor: Actor,
    requisitionId: string,
    input: { locale: string; text: string; rubricVersionId?: string | null },
  ): Promise<AdRevision> {
    requireCapability(actor, 'requisition:write');
    const requisition = requireSameTenant(actor, await this.deps.repo.getRequisition(requisitionId));
    const now = this.deps.clock().toISOString();
    const ad: AdRevision = {
      id: this.deps.newId('ad'),
      product: PRODUCT,
      tenantId: actor.tenantId,
      requisitionId: requisition.id,
      rubricVersionId: input.rubricVersionId ?? requisition.rubricVersionId,
      locale: input.locale,
      text: input.text,
      status: 'draft',
      previewHash: sha256({ locale: input.locale, text: input.text }),
      createdAt: now,
      version: 1,
    };
    await this.deps.repo.createAdRevision(ad);
    await appendAudit(this.deps, { tenantId: actor.tenantId, actorId: actor.membershipId, action: 'requisition.ad_drafted', subjectRef: ad.id });
    return ad;
  }
}
