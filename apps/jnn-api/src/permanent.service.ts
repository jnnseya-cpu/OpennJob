import { Inject, Injectable } from '@nestjs/common';
import {
  assessTransferWindow,
  assertPermanentTransition,
  chargesExternalFee,
  computePlacementFee,
  computeRebate,
  REQUISITION_ROUTES,
  type PermanentStage,
  type RequisitionRoute,
} from '@jnn/core';
import type { Actor } from './auth';
import { JNN_DEPS } from './auth';
import { requireCapability, requireSameTenant } from './access';
import type { JnnDeps } from './deps';
import { forbidden, validation } from './errors';
import { appendAudit } from './ledger';
import type {
  FeeGuaranteeCase,
  PermanentHire,
  PermanentOffer,
  PlacementFeeObligation,
  RoleBlueprintV2,
  RouteApproval,
  TransferFeeAssessment,
} from './permanent-types';

const V2_SECTIONS = ['CV', 'APPLICATION', 'COMPETENCY', 'BEHAVIOUR', 'TECHNICAL'] as const;

/**
 * Permanent, fixed-term and internal/group recruitment (§16). JNN introduces a candidate and
 * earns a fee from the employer; the employer is the legal employer. No payroll, KID, timesheet
 * or wage lives here, and the candidate is never charged. Every fee is a DRAFT obligation until
 * finance records the real invoice — nothing here moves money. A permanent placement always ends
 * with a human handoff to the employer, who makes the hiring decision; an employer block is an
 * adverse outcome and needs a recorded human decision.
 */
@Injectable()
export class PermanentService {
  constructor(@Inject(JNN_DEPS) private readonly deps: JnnDeps) {}

  async approveRoute(
    actor: Actor,
    requisitionId: string,
    input: { route: RequisitionRoute; employingEntityRef: string; salaryPence: number | null; currency: string; feeBps: number | null },
  ): Promise<RouteApproval> {
    requireCapability(actor, 'requisition:approve');
    const requisition = requireSameTenant(actor, await this.deps.repo.getRequisition(requisitionId));
    if (!REQUISITION_ROUTES.includes(input.route)) throw validation(`unknown route ${input.route}`);
    if (chargesExternalFee(input.route) && (input.feeBps === null || input.feeBps <= 0)) {
      throw validation('a fee-charging route needs an agreed fee rate');
    }
    const now = this.deps.clock().toISOString();
    const record: RouteApproval = {
      id: this.deps.newId('perm'),
      product: 'JNN_R',
      tenantId: requisition.tenantId,
      requisitionId,
      route: input.route,
      employingEntityRef: input.employingEntityRef,
      salaryPence: input.salaryPence,
      currency: input.currency,
      feeBps: input.feeBps,
      approvedBy: actor.membershipId,
      createdAt: now,
      version: 1,
    };
    await this.deps.repo.createRouteApproval(record);
    await appendAudit(this.deps, { tenantId: requisition.tenantId, actorId: actor.membershipId, action: 'permanent.route_approved', subjectRef: requisitionId, detail: { route: input.route } });
    return record;
  }

  async approveBlueprintV2(actor: Actor, requisitionId: string, input: { sections: { section: string; weight: number }[]; responsibilitiesRef: string }): Promise<RoleBlueprintV2> {
    requireCapability(actor, 'blueprint:approve');
    const requisition = requireSameTenant(actor, await this.deps.repo.getRequisition(requisitionId));
    const provided = input.sections.map((s) => s.section);
    for (const s of V2_SECTIONS) if (!provided.includes(s)) throw validation(`the v2 blueprint must cover the ${s} domain`);
    if (provided.length !== V2_SECTIONS.length) throw validation('the v2 blueprint must cover exactly the five domains');
    const total = input.sections.reduce((a, s) => a + s.weight, 0);
    if (total !== 100) throw validation('blueprint section weights must sum to 100');
    const now = this.deps.clock().toISOString();
    const blueprint: RoleBlueprintV2 = {
      id: this.deps.newId('bpv2'),
      product: 'JNN_R',
      tenantId: requisition.tenantId,
      requisitionId,
      sections: input.sections.map((s) => ({ section: s.section as RoleBlueprintV2['sections'][number]['section'], weight: s.weight })),
      responsibilitiesRef: input.responsibilitiesRef,
      approvedBy: actor.membershipId,
      status: 'approved',
      createdAt: now,
      version: 1,
    };
    await this.deps.repo.createRoleBlueprintV2(blueprint);
    await appendAudit(this.deps, { tenantId: requisition.tenantId, actorId: actor.membershipId, action: 'permanent.blueprint_v2_approved', subjectRef: requisitionId });
    return blueprint;
  }

  async extendOffer(actor: Actor, applicationId: string, input: { salaryPence: number; currency: string; startDate: string; probationMonths: number }): Promise<PermanentOffer> {
    requireCapability(actor, 'offer:approve');
    const application = requireSameTenant(actor, await this.deps.repo.getApplication(applicationId));
    const route = await this.deps.repo.findRouteApproval(application.requisitionId);
    if (!route) throw validation('approve a recruitment route before extending a permanent offer');
    if (input.salaryPence <= 0) throw validation('a permanent offer needs a positive salary');
    const now = this.deps.clock().toISOString();
    const offer: PermanentOffer = {
      id: this.deps.newId('perm'),
      product: 'JNN_R',
      tenantId: application.tenantId,
      applicationId,
      requisitionId: application.requisitionId,
      route: route.route,
      salaryPence: input.salaryPence,
      currency: input.currency,
      startDate: input.startDate,
      probationMonths: input.probationMonths,
      status: 'extended',
      createdAt: now,
      version: 1,
    };
    await this.deps.repo.createPermanentOffer(offer);
    await appendAudit(this.deps, { tenantId: application.tenantId, actorId: actor.membershipId, action: 'permanent.offer_extended', subjectRef: offer.id });
    return offer;
  }

  /** The candidate accepts (or declines) their own offer; acceptance opens the employer handoff. */
  async respondToOffer(actor: Actor, offerId: string, accept: boolean): Promise<PermanentOffer> {
    requireCapability(actor, 'candidate:self');
    const offer = requireSameTenant(actor, await this.deps.repo.getPermanentOffer(offerId));
    const application = requireSameTenant(actor, await this.deps.repo.getApplication(offer.applicationId));
    if (application.subject !== actor.subject) throw forbidden('not your application');
    if (offer.status !== 'extended') throw validation(`offer is ${offer.status}`);
    const now = this.deps.clock().toISOString();
    offer.status = accept ? 'accepted' : 'declined';
    offer.version += 1;
    await this.deps.repo.savePermanentOffer(offer);
    if (accept) {
      const hire: PermanentHire = {
        id: this.deps.newId('perm'),
        product: 'JNN_R',
        tenantId: offer.tenantId,
        applicationId: offer.applicationId,
        offerId: offer.id,
        requisitionId: offer.requisitionId,
        route: offer.route,
        stage: 'PERM_EMPLOYER_HANDOFF_PENDING',
        readiness: null,
        startDate: null,
        createdAt: now,
        updatedAt: now,
        version: 1,
      };
      await this.deps.repo.createPermanentHire(hire);
    }
    await appendAudit(this.deps, { tenantId: offer.tenantId, actorId: actor.membershipId, action: accept ? 'permanent.offer_accepted' : 'permanent.offer_declined', subjectRef: offer.id });
    return offer;
  }

  private async advance(actor: Actor, hireId: string, to: PermanentStage, humanDecision = false): Promise<PermanentHire> {
    requireCapability(actor, 'placement:approve');
    const hire = requireSameTenant(actor, await this.deps.repo.getPermanentHire(hireId));
    hire.stage = assertPermanentTransition(hire.stage, to, { humanDecision });
    hire.updatedAt = this.deps.clock().toISOString();
    hire.version += 1;
    await this.deps.repo.savePermanentHire(hire);
    await appendAudit(this.deps, { tenantId: hire.tenantId, actorId: actor.membershipId, action: 'permanent.stage', subjectRef: hire.id, detail: { stage: to } });
    return hire;
  }

  /** The employer accepts or blocks the handoff; a block is adverse and carries a human decision. */
  employerDecision(actor: Actor, hireId: string, accepted: boolean): Promise<PermanentHire> {
    return accepted ? this.advance(actor, hireId, 'PERM_EMPLOYER_ACCEPTED') : this.advance(actor, hireId, 'PERM_EMPLOYER_BLOCKED', true);
  }

  async beginReadiness(actor: Actor, hireId: string): Promise<PermanentHire> {
    const hire = await this.advance(actor, hireId, 'PERM_LOCAL_CLEARANCE_AND_READINESS');
    hire.readiness = 'PENDING_CHECKS';
    await this.deps.repo.savePermanentHire(hire);
    return hire;
  }

  async markReady(actor: Actor, hireId: string): Promise<PermanentHire> {
    requireCapability(actor, 'placement:approve');
    const hire = requireSameTenant(actor, await this.deps.repo.getPermanentHire(hireId));
    if (hire.stage !== 'PERM_LOCAL_CLEARANCE_AND_READINESS') throw validation('readiness is only set during the clearance stage');
    hire.readiness = 'READY_TO_START';
    hire.updatedAt = this.deps.clock().toISOString();
    hire.version += 1;
    await this.deps.repo.savePermanentHire(hire);
    return hire;
  }

  async confirmStart(actor: Actor, hireId: string, startDate: string): Promise<PermanentHire> {
    requireCapability(actor, 'placement:approve');
    const existing = requireSameTenant(actor, await this.deps.repo.getPermanentHire(hireId));
    if (existing.readiness !== 'READY_TO_START') throw validation('confirm readiness before a start');
    const hire = await this.advance(actor, hireId, 'PERM_START_CONFIRMED');
    hire.startDate = startDate;
    await this.deps.repo.savePermanentHire(hire);
    return hire;
  }

  beginAftercare(actor: Actor, hireId: string): Promise<PermanentHire> {
    return this.advance(actor, hireId, 'PERM_AFTERCARE_ACTIVE');
  }
  beginGuaranteeReview(actor: Actor, hireId: string): Promise<PermanentHire> {
    return this.advance(actor, hireId, 'GUARANTEE_REVIEW');
  }
  closePlacement(actor: Actor, hireId: string): Promise<PermanentHire> {
    return this.advance(actor, hireId, 'PLACEMENT_CLOSED');
  }

  /** Draft a placement-fee obligation from the signed salary. Finance records the real invoice later. */
  async proposeFee(actor: Actor, hireId: string, input: { feeBps?: number; vatBps: number; trigger: PlacementFeeObligation['trigger'] }): Promise<PlacementFeeObligation> {
    requireCapability(actor, 'finance:manage');
    const hire = requireSameTenant(actor, await this.deps.repo.getPermanentHire(hireId));
    const offer = requireSameTenant(actor, await this.deps.repo.getPermanentOffer(hire.offerId));
    const route = await this.deps.repo.findRouteApproval(hire.requisitionId);
    const feeBps = input.feeBps ?? route?.feeBps ?? null;
    if (feeBps === null || feeBps <= 0) throw validation('a fee needs an agreed rate');
    const computed = computePlacementFee({ salaryPence: offer.salaryPence, feeBps, vatBps: input.vatBps });
    const now = this.deps.clock().toISOString();
    const fee: PlacementFeeObligation = {
      id: this.deps.newId('fee'),
      product: 'JNN_R',
      tenantId: hire.tenantId,
      hireId,
      mandateRef: route?.id ?? 'no-route',
      salaryPence: offer.salaryPence,
      feeBps,
      vatBps: input.vatBps,
      feeExVatPence: computed.feeExVatPence,
      vatPence: computed.vatPence,
      invoiceGrossPence: computed.invoiceGrossPence,
      trigger: input.trigger,
      status: 'draft',
      invoiceRef: null,
      createdAt: now,
      version: 1,
    };
    await this.deps.repo.createPlacementFee(fee);
    await appendAudit(this.deps, { tenantId: hire.tenantId, actorId: actor.membershipId, action: 'permanent.fee_drafted', subjectRef: fee.id, detail: { feeBps } });
    return fee;
  }

  async recordInvoice(actor: Actor, feeId: string, invoiceRef: string): Promise<PlacementFeeObligation> {
    requireCapability(actor, 'finance:manage');
    const fee = requireSameTenant(actor, await this.deps.repo.getPlacementFee(feeId));
    fee.status = 'invoice_recorded';
    fee.invoiceRef = invoiceRef;
    fee.version += 1;
    await this.deps.repo.savePlacementFee(fee);
    return fee;
  }

  /** A guarantee/rebate credit if a placement ends within the guarantee window. */
  async proposeGuaranteeCredit(actor: Actor, feeId: string, input: { rebateBps: number; reason: string }): Promise<FeeGuaranteeCase> {
    requireCapability(actor, 'finance:manage');
    const fee = requireSameTenant(actor, await this.deps.repo.getPlacementFee(feeId));
    const rebate = computeRebate(fee.feeExVatPence, input.rebateBps, fee.vatBps);
    const now = this.deps.clock().toISOString();
    const kase: FeeGuaranteeCase = {
      id: this.deps.newId('guar'),
      product: 'JNN_R',
      tenantId: fee.tenantId,
      feeId,
      rebateBps: input.rebateBps,
      creditExVatPence: rebate.creditExVatPence,
      creditVatPence: rebate.creditVatPence,
      creditGrossPence: rebate.creditGrossPence,
      netFeeExVatPence: rebate.netFeeExVatPence,
      reason: input.reason,
      status: 'proposed',
      createdAt: now,
      version: 1,
    };
    await this.deps.repo.createFeeGuaranteeCase(kase);
    await appendAudit(this.deps, { tenantId: fee.tenantId, actorId: actor.membershipId, action: 'permanent.guarantee_proposed', subjectRef: kase.id });
    return kase;
  }

  /** Temp-to-perm transfer-fee window (Conduct Regs, Reg 10). The result always needs human review. */
  async assessTransfer(actor: Actor, applicationId: string, input: { firstStartDate: string; lastWorkedDate: string; longestGapDays?: number }): Promise<TransferFeeAssessment> {
    requireCapability(actor, 'placement:approve');
    const application = requireSameTenant(actor, await this.deps.repo.getApplication(applicationId));
    const window = assessTransferWindow(input);
    const now = this.deps.clock().toISOString();
    const assessment: TransferFeeAssessment = {
      id: this.deps.newId('xfer'),
      product: 'JNN_R',
      tenantId: application.tenantId,
      applicationId,
      firstStartDate: input.firstStartDate,
      lastWorkedDate: input.lastWorkedDate,
      longestGapDays: input.longestGapDays ?? 0,
      fourteenWeekEnd: window.fourteenWeekEnd,
      eightWeekEnd: window.eightWeekEnd,
      relevantPeriodEnd: window.relevantPeriodEnd,
      resetByGap: window.resetByGap,
      reviewerRef: null,
      decision: null,
      createdAt: now,
      version: 1,
    };
    await this.deps.repo.createTransferFeeAssessment(assessment);
    await appendAudit(this.deps, { tenantId: application.tenantId, actorId: actor.membershipId, action: 'permanent.transfer_assessed', subjectRef: assessment.id, detail: { resetByGap: window.resetByGap } });
    return assessment;
  }
}
