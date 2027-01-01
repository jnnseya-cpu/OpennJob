import { Inject, Injectable } from '@nestjs/common';
import { assertNoAutomaticAdverse, isHumanAdjudicated, validateIntegrityEvent, ContractError, type IntegrityCaseState, type IntegrityEventType } from '@jnn/core';
import type { Actor } from './auth';
import { JNN_DEPS } from './auth';
import { requireCapability, requireSameTenant } from './access';
import type { JnnDeps } from './deps';
import { validation } from './errors';
import { appendAudit } from './ledger';
import type { AuthenticityVerification, IntegrityCase, IntegrityMode, IntegrityPolicyVersion } from './integrity-types';

/**
 * Assessment integrity (§18). Pre-interview tests are self-administered with no live human
 * supervision; the product records only a small allowlist of minimal events and NEVER makes an
 * automatic adverse decision. An integrity concern leads to a human adjudicator, a fresh
 * self-administered equivalent, or a later human-interview validation — never an automatic failure,
 * score haircut or blacklist. Integrity status is kept separate from the merit score.
 */
@Injectable()
export class IntegrityService {
  constructor(@Inject(JNN_DEPS) private readonly deps: JnnDeps) {}

  async approvePolicy(
    actor: Actor,
    input: { blueprintRef: string; mode: IntegrityMode; instructions: string; permittedAids: string; requiredVerification: boolean; reasonableAdjustments: string },
  ): Promise<IntegrityPolicyVersion> {
    requireCapability(actor, 'integrity:review');
    const now = this.deps.clock().toISOString();
    const policy: IntegrityPolicyVersion = {
      id: this.deps.newId('isess'),
      product: 'JNN_R',
      tenantId: actor.tenantId,
      blueprintRef: input.blueprintRef,
      mode: input.mode,
      instructions: input.instructions,
      permittedAids: input.permittedAids,
      requiredVerification: input.requiredVerification,
      reasonableAdjustments: input.reasonableAdjustments,
      approvedBy: actor.membershipId,
      status: 'approved',
      createdAt: now,
      version: 1,
    };
    await this.deps.repo.createIntegrityPolicy(policy);
    await appendAudit(this.deps, { tenantId: actor.tenantId, actorId: actor.membershipId, action: 'integrity.policy_approved', subjectRef: policy.id, detail: { mode: input.mode } });
    return policy;
  }

  async openCase(actor: Actor, applicationId: string, attemptRef: string): Promise<IntegrityCase> {
    requireCapability(actor, 'integrity:review');
    const application = requireSameTenant(actor, await this.deps.repo.getApplication(applicationId));
    const now = this.deps.clock().toISOString();
    const kase: IntegrityCase = {
      id: this.deps.newId('icase'),
      product: 'JNN_R',
      tenantId: application.tenantId,
      applicationId,
      attemptRef,
      status: 'ATTEMPT_ACTIVE',
      events: [],
      claimantExplanation: null,
      adjudicatorRef: null,
      decisionReason: null,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };
    await this.deps.repo.createIntegrityCase(kase);
    await appendAudit(this.deps, { tenantId: application.tenantId, actorId: actor.membershipId, action: 'integrity.case_opened', subjectRef: kase.id });
    return kase;
  }

  /** Append a minimal, allowlisted integrity event. Recording an event never changes the outcome. */
  async recordEvent(actor: Actor, caseId: string, eventType: IntegrityEventType, evidenceRef?: string): Promise<IntegrityCase> {
    requireCapability(actor, 'integrity:review');
    const kase = requireSameTenant(actor, await this.deps.repo.getIntegrityCase(caseId));
    const now = this.deps.clock().toISOString();
    const eventId = this.deps.newId('evt');
    // Validate the event through the core contract: JNN_R-only, allowlisted type, no device content.
    try {
      validateIntegrityEvent({ schema_version: 1, product_id: 'JNN_R', case_ref: caseId, attempt_ref: kase.attemptRef, event_id: eventId, event_type: eventType, occurred_at: now, ...(evidenceRef ? { evidence_ref: evidenceRef } : {}) });
    } catch (e) {
      if (e instanceof ContractError) throw validation(`integrity event rejected: ${e.message}`);
      throw e;
    }
    kase.events.push({ eventId, eventType, occurredAt: now, evidenceRef: evidenceRef ?? null });
    // A submission moves the case to awaiting review, but a flag never auto-decides anything.
    if (eventType === 'ATTEMPT_SUBMITTED' && kase.status === 'ATTEMPT_ACTIVE') kase.status = 'SUBMITTED_UNREVIEWED';
    if (eventType === 'HUMAN_REVIEW_REQUESTED') kase.status = 'REVIEW_REQUIRED';
    kase.updatedAt = now;
    kase.version += 1;
    await this.deps.repo.saveIntegrityCase(kase);
    await appendAudit(this.deps, { tenantId: kase.tenantId, actorId: actor.membershipId, action: 'integrity.event', subjectRef: kase.id, detail: { eventType } });
    return kase;
  }

  /**
   * A human adjudicator resolves the case. Only the human-adjudicated terminal states are allowed
   * here, and the guard forbids an automatic adverse outcome — the decision is always a person's.
   */
  async reviewCase(actor: Actor, caseId: string, status: IntegrityCaseState, reason: string, claimantExplanation?: string): Promise<IntegrityCase> {
    requireCapability(actor, 'integrity:review');
    const kase = requireSameTenant(actor, await this.deps.repo.getIntegrityCase(caseId));
    if (!isHumanAdjudicated(status)) throw validation('only a human-adjudicated outcome may be set here');
    // The outcome is a human's (automatic:false); an adverse NOT_VERIFIED is allowed only with a reason.
    assertNoAutomaticAdverse({ automatic: false, adverse: status === 'NOT_VERIFIED_WITH_REASON' });
    if (status === 'NOT_VERIFIED_WITH_REASON' && reason.trim().length === 0) throw validation('a not-verified outcome must record a reason');
    const now = this.deps.clock().toISOString();
    kase.status = status;
    kase.adjudicatorRef = actor.membershipId;
    kase.decisionReason = reason;
    kase.claimantExplanation = claimantExplanation ?? kase.claimantExplanation;
    kase.updatedAt = now;
    kase.version += 1;
    await this.deps.repo.saveIntegrityCase(kase);
    await appendAudit(this.deps, { tenantId: kase.tenantId, actorId: actor.membershipId, action: 'integrity.adjudicated', subjectRef: kase.id, detail: { status } });
    return kase;
  }

  async createAuthenticity(actor: Actor, caseId: string, input: { freshItemVersion: string; responseRef: string; expiresAt: string }): Promise<AuthenticityVerification> {
    requireCapability(actor, 'integrity:review');
    const kase = requireSameTenant(actor, await this.deps.repo.getIntegrityCase(caseId));
    const now = this.deps.clock().toISOString();
    const verification: AuthenticityVerification = {
      id: this.deps.newId('iverif'),
      product: 'JNN_R',
      tenantId: kase.tenantId,
      caseId,
      freshItemVersion: input.freshItemVersion,
      responseRef: input.responseRef,
      status: 'PENDING',
      mark: null,
      expiresAt: input.expiresAt,
      createdAt: now,
      version: 1,
    };
    await this.deps.repo.createAuthenticityVerification(verification);
    await appendAudit(this.deps, { tenantId: kase.tenantId, actorId: actor.membershipId, action: 'integrity.authenticity_created', subjectRef: verification.id });
    return verification;
  }

  async listCases(actor: Actor): Promise<IntegrityCase[]> {
    requireCapability(actor, 'integrity:review');
    return this.deps.repo.listIntegrityCasesByTenant(actor.tenantId);
  }
}
