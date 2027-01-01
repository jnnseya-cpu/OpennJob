import { Inject, Injectable } from '@nestjs/common';
import {
  classifyDistance, geodesicDistanceMetres, DISTANCE_METHOD, MAX_DISTANCE_METRES,
  type LocationCaseState, type ProvisionalDistanceState, type RequisitionRoute,
} from '@jnn/core';
import type { Actor } from './auth';
import { JNN_DEPS } from './auth';
import { requireCapability, requireSameTenant } from './access';
import type { JnnDeps } from './deps';
import { sha256 } from './envelope';
import { notFound, validation } from './errors';
import { appendAudit } from './ledger';
import type { BaseType, JobBaseVersion, LocalCase, LocalClaim, LocalPolicyVersion, LocalStatusView } from './local-types';

/**
 * Local workforce sourcing and placement control — the JNN 30-mile policy (§17). The distance gate
 * is deterministic (the proven @jnn/core classifier over exact metres and an uncertainty band); a
 * provisional status is candidate discovery, never a decision. A human verifier issues the final
 * VERIFIED / LEGAL_ADJUSTMENT clearance with authorised evidence — the AI and the deterministic
 * service never decide an exception, reject a candidate, widen the radius, or use location as merit.
 * No home address, postcode or coordinate is ever stored in clear, logged, or put in an event.
 */
@Injectable()
export class LocalService {
  constructor(@Inject(JNN_DEPS) private readonly deps: JnnDeps) {}

  // ---- Work base and policy (L01) ----

  async createBaseVersion(
    actor: Actor,
    requisitionId: string,
    input: { employerRef: string; baseType: BaseType; publicArea: string; coordinatesRef?: string; precisionMetres?: string; workPattern: string; primaryBase: boolean; effectiveFrom: string },
  ): Promise<JobBaseVersion> {
    requireCapability(actor, 'local:policy');
    const requisition = requireSameTenant(actor, await this.deps.repo.getRequisition(requisitionId));
    const now = this.deps.clock().toISOString();
    const base: JobBaseVersion = {
      id: this.deps.newId('base'),
      product: 'JNN_R',
      tenantId: requisition.tenantId,
      requisitionId,
      employerRef: input.employerRef,
      baseType: input.baseType,
      publicArea: input.publicArea,
      coordinatesRef: input.coordinatesRef ?? null,
      precisionMetres: input.precisionMetres ?? null,
      workPattern: input.workPattern,
      primaryBase: input.primaryBase,
      effectiveFrom: input.effectiveFrom,
      approvedBy: null,
      status: 'draft',
      hash: sha256({ requisitionId, baseType: input.baseType, publicArea: input.publicArea, effectiveFrom: input.effectiveFrom }),
      createdAt: now,
      version: 1,
    };
    await this.deps.repo.createBaseVersion(base);
    await appendAudit(this.deps, { tenantId: base.tenantId, actorId: actor.membershipId, action: 'local.base_created', subjectRef: base.id, detail: { baseType: input.baseType } });
    return base;
  }

  async approveBaseVersion(actor: Actor, id: string): Promise<JobBaseVersion> {
    requireCapability(actor, 'local:policy');
    const base = requireSameTenant(actor, await this.deps.repo.getBaseVersion(id));
    if (base.status === 'approved') return base;
    base.status = 'approved';
    base.approvedBy = actor.membershipId;
    base.version += 1;
    await this.deps.repo.saveBaseVersion(base);
    await appendAudit(this.deps, { tenantId: base.tenantId, actorId: actor.membershipId, action: 'local.base_approved', subjectRef: base.id });
    return base;
  }

  async approvePolicy(actor: Actor, input: { routes: RequisitionRoute[]; legalBasis: string; proportionalityNote: string }): Promise<LocalPolicyVersion> {
    requireCapability(actor, 'local:policy');
    const now = this.deps.clock().toISOString();
    const policy: LocalPolicyVersion = {
      id: this.deps.newId('lpol'),
      product: 'JNN_R',
      tenantId: actor.tenantId,
      routes: input.routes,
      maxDistanceMetres: MAX_DISTANCE_METRES, // fixed 30 miles; never widened by the agent
      method: DISTANCE_METHOD,
      legalBasis: input.legalBasis,
      proportionalityNote: input.proportionalityNote,
      approvedBy: actor.membershipId,
      status: 'approved',
      createdAt: now,
      version: 1,
    };
    await this.deps.repo.createLocalPolicy(policy);
    await appendAudit(this.deps, { tenantId: actor.tenantId, actorId: actor.membershipId, action: 'local.policy_approved', subjectRef: policy.id });
    return policy;
  }

  // ---- Candidate claim (L02) ----

  async submitClaim(actor: Actor, applicationId: string, input: { postcodeRef: string; intent: 'CURRENT_BASE' | 'RELOCATING'; confirmed: boolean }): Promise<LocalClaim> {
    requireCapability(actor, 'candidate:self');
    const application = await this.deps.repo.getApplication(applicationId);
    if (!application || application.subject !== actor.subject) throw notFound('application not found');
    const now = this.deps.clock().toISOString();
    const claim: LocalClaim = {
      id: this.deps.newId('claim'),
      product: 'JNN_R',
      tenantId: application.tenantId,
      applicationId,
      subject: actor.subject,
      postcodeRef: input.postcodeRef,
      intent: input.intent,
      confirmed: input.confirmed,
      createdAt: now,
      version: 1,
    };
    await this.deps.repo.createLocalClaim(claim);
    await appendAudit(this.deps, { tenantId: application.tenantId, actorId: actor.membershipId, action: 'local.claim_submitted', subjectRef: claim.id, detail: { intent: input.intent } });
    return claim;
  }

  // ---- Deterministic distance case (L03) ----

  private toState(provisional: ProvisionalDistanceState): LocationCaseState {
    return provisional; // the provisional names map 1:1 onto the provisional LocationCase states
  }

  /**
   * Compute a provisional distance case. Either a measured distance+uncertainty (from an approved
   * geo service) or authorised coordinates may be supplied; coordinates are classified with the
   * supplied precision band and are NOT persisted. The result is provisional only — never a final
   * clearance.
   */
  async computeCase(
    actor: Actor,
    applicationId: string,
    input: { distanceMetres?: string; uncertaintyMetres?: string; baseCoord?: { lat: number; lon: number }; candidateCoord?: { lat: number; lon: number }; uncertaintyBandMetres?: string },
  ): Promise<LocalCase> {
    requireCapability(actor, 'local:verify');
    const application = requireSameTenant(actor, await this.deps.repo.getApplication(applicationId));
    const claim = await this.deps.repo.findLocalClaimByApplication(applicationId);
    if (!claim) throw validation('no local claim to assess');
    const bases = (await this.deps.repo.listBaseVersionsByRequisition(application.requisitionId)).filter((b) => b.status === 'approved' && b.primaryBase);
    const base = bases[bases.length - 1];
    if (!base) throw validation('no approved primary base for this requisition');
    const policies = (await this.deps.repo.listLocalPoliciesByTenant(actor.tenantId)).filter((p) => p.status === 'approved');
    const policy = policies[policies.length - 1];
    if (!policy) throw validation('no approved local policy');

    let distanceMetres: string | null;
    let uncertaintyMetres: string | null;
    if (input.distanceMetres !== undefined) {
      distanceMetres = input.distanceMetres;
      uncertaintyMetres = input.uncertaintyMetres ?? null;
    } else if (input.baseCoord && input.candidateCoord) {
      const d = geodesicDistanceMetres(input.baseCoord, input.candidateCoord);
      distanceMetres = Number.isNaN(d) ? null : d.toFixed(6);
      uncertaintyMetres = input.uncertaintyBandMetres ?? null;
    } else {
      distanceMetres = null;
      uncertaintyMetres = null;
    }
    const provisional = classifyDistance(distanceMetres, uncertaintyMetres);

    const now = this.deps.clock().toISOString();
    // A new case supersedes any prior live case for this application.
    const prior = await this.deps.repo.findLocalCaseByApplication(applicationId);
    const id = this.deps.newId('lcase');
    if (prior) {
      prior.supersededBy = id;
      prior.version += 1;
      await this.deps.repo.saveLocalCase(prior);
    }
    const kase: LocalCase = {
      id,
      product: 'JNN_R',
      tenantId: application.tenantId,
      applicationId,
      baseVersionId: base.id,
      policyVersionId: policy.id,
      claimId: claim.id,
      distanceMetres,
      uncertaintyMetres,
      provisionalState: provisional,
      status: this.toState(provisional),
      reviewerRef: null,
      evidenceRef: null,
      decisionReason: null,
      supersededBy: null,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };
    await this.deps.repo.createLocalCase(kase);
    // The event carries only an opaque id and a status — never a distance or address.
    await appendAudit(this.deps, { tenantId: application.tenantId, actorId: actor.membershipId, action: 'local.case_computed', subjectRef: kase.id, detail: { provisional } });
    return kase;
  }

  // ---- Human clearance decision (L04) ----

  async reviewDecide(
    actor: Actor,
    caseId: string,
    input: { status: 'VERIFIED_IN_RADIUS' | 'VERIFIED_OUTSIDE_RADIUS' | 'LEGAL_ADJUSTMENT_APPROVED' | 'RELOCATION_PENDING' | 'REVIEW_REQUIRED'; evidenceRef?: string; reason: string },
  ): Promise<LocalCase> {
    requireCapability(actor, 'local:verify');
    const kase = requireSameTenant(actor, await this.deps.repo.getLocalCase(caseId));
    if (kase.supersededBy) throw validation('this case has been superseded; assess the current one');
    const needsEvidence = input.status === 'VERIFIED_IN_RADIUS' || input.status === 'VERIFIED_OUTSIDE_RADIUS' || input.status === 'LEGAL_ADJUSTMENT_APPROVED';
    if (needsEvidence && !input.evidenceRef) throw validation('a verified or legal-adjustment clearance needs approved evidence');
    const now = this.deps.clock().toISOString();
    kase.status = input.status;
    kase.reviewerRef = actor.membershipId;
    kase.evidenceRef = input.evidenceRef ?? null;
    kase.decisionReason = input.reason;
    kase.updatedAt = now;
    kase.version += 1;
    await this.deps.repo.saveLocalCase(kase);
    await appendAudit(this.deps, { tenantId: kase.tenantId, actorId: actor.membershipId, action: 'local.clearance_decided', subjectRef: kase.id, detail: { status: input.status } });
    return kase;
  }

  /** Verifier view: includes the exact distance (restricted). */
  async getCaseForVerifier(actor: Actor, applicationId: string): Promise<LocalCase | undefined> {
    requireCapability(actor, 'local:verify');
    const kase = await this.deps.repo.findLocalCaseByApplication(applicationId);
    if (kase) requireSameTenant(actor, kase);
    return kase;
  }

  /** Recruiter/hirer view: an outcome and follow-up only — never the distance or address. */
  async getStatus(actor: Actor, applicationId: string): Promise<LocalStatusView> {
    requireCapability(actor, 'application:read_evidence');
    requireSameTenant(actor, await this.deps.repo.getApplication(applicationId));
    const kase = await this.deps.repo.findLocalCaseByApplication(applicationId);
    if (!kase) return { applicationId, status: 'NOT_COLLECTED', provisionalState: 'REVIEW_REQUIRED', followUpRequired: true };
    const settled = kase.status === 'VERIFIED_IN_RADIUS' || kase.status === 'LEGAL_ADJUSTMENT_APPROVED';
    return { applicationId, status: kase.status, provisionalState: kase.provisionalState, followUpRequired: !settled };
  }
}
