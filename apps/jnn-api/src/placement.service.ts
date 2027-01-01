import { Inject, Injectable } from '@nestjs/common';
import type { Actor } from './auth';
import { JNN_DEPS } from './auth';
import { requireCapability, requireSameTenant } from './access';
import type { JnnDeps } from './deps';
import { conflict, validation } from './errors';
import { appendAudit, appendOutbox } from './ledger';
import { transition } from './lifecycle-util';
import type { HandoffChannel } from './ports';
import type { PlacementIntent } from './placement-types';
import type { Application } from './job-types';
import { PRODUCT } from './types';

/**
 * Placement handoff and assignment (R07, R44, §15.5, R-T42). Acceptance produces ONE placement
 * intent; a duplicate handoff returns the same intent. The handoff is a native secure manual
 * package by default — the VERYX bridge is off. No actual start until a real employer readiness
 * receipt says READY_TO_START, and never a second live assignment on the same requisition (no
 * double-fill). Employer block is an adverse outcome and needs a recorded human decision.
 */
@Injectable()
export class PlacementService {
  constructor(@Inject(JNN_DEPS) private readonly deps: JnnDeps) {}

  private async assertNoLiveAssignment(application: Application): Promise<void> {
    const siblings = (await this.deps.repo.listApplicationsByTenant(application.tenantId)).filter(
      (a) => a.requisitionId === application.requisitionId && a.id !== application.id,
    );
    if (siblings.some((a) => a.stage === 'ASSIGNMENT_ACTIVE' || a.stage === 'START_CONFIRMED' || a.stage === 'EMPLOYMENT_READY')) {
      throw conflict('This requisition already has a placement in progress (no double-fill)');
    }
  }

  async requestHandoff(actor: Actor, applicationId: string, channel: HandoffChannel = 'manual'): Promise<PlacementIntent> {
    requireCapability(actor, 'placement:approve');
    const application = requireSameTenant(actor, await this.deps.repo.getApplication(applicationId));
    if (application.stage !== 'ACCEPTED' && application.stage !== 'PLACEMENT_HANDOFF_PENDING') {
      throw validation(`Handoff needs an accepted offer (stage is ${application.stage})`);
    }
    if (channel === 'veryx_bridge' && !this.deps.employerHandoff.bridgeConnected) {
      throw validation('The VERYX bridge is not connected; use the manual handoff');
    }
    // Idempotent: a duplicate handoff returns the same single intent (R-T42).
    const existing = await this.deps.repo.findIntentByApplication(applicationId);
    if (existing) return existing;

    await this.assertNoLiveAssignment(application);
    const offer = await this.deps.repo.findOfferByApplication(applicationId);
    if (!offer || offer.status !== 'accepted') throw validation('No accepted offer to hand off');

    const result = await this.deps.employerHandoff.handoff({ intentId: applicationId, channel, newReceiptRef: () => this.deps.newId('receipt') });
    const now = this.deps.clock().toISOString();
    const intent: PlacementIntent = {
      id: this.deps.newId('intent'),
      product: PRODUCT,
      tenantId: application.tenantId,
      applicationId,
      requisitionId: application.requisitionId,
      offerId: offer.id,
      route: offer.route,
      handoffChannel: channel,
      handoffReceiptRef: result.receiptRef,
      status: 'awaiting_employer_receipt',
      readiness: null,
      blockers: [],
      startConfirmedDate: null,
      createdAt: now,
      version: 1,
    };
    await this.deps.repo.createIntent(intent);
    if (application.stage === 'ACCEPTED') {
      application.stage = transition(application.stage, 'PLACEMENT_HANDOFF_PENDING');
      application.updatedAt = now;
      application.version += 1;
      await this.deps.repo.saveApplication(application);
    }
    await appendAudit(this.deps, { tenantId: application.tenantId, actorId: actor.membershipId, action: 'placement.handoff_requested', subjectRef: intent.id, detail: { channel, bridgeConnected: this.deps.employerHandoff.bridgeConnected } });
    await appendOutbox(this.deps, { tenantId: application.tenantId, type: 'PlacementHandoffRequested.v1', aggregateId: intent.id, aggregateVersion: 1, correlationId: applicationId, data: {} });
    return intent;
  }

  /** An operator records the actual employer's readiness receipt (manual by default). */
  async recordReadiness(
    actor: Actor,
    applicationId: string,
    input: { accepted: boolean; readiness?: 'PENDING_CHECKS' | 'READY_TO_START'; blockers?: string[] },
  ): Promise<PlacementIntent> {
    requireCapability(actor, 'placement:approve');
    const application = requireSameTenant(actor, await this.deps.repo.getApplication(applicationId));
    if (application.stage !== 'PLACEMENT_HANDOFF_PENDING') throw validation(`No handoff awaiting a receipt (stage is ${application.stage})`);
    const intent = await this.deps.repo.findIntentByApplication(applicationId);
    if (!intent) throw validation('No placement intent to update');

    const now = this.deps.clock().toISOString();
    if (input.accepted) {
      intent.status = 'employer_accepted';
      intent.readiness = input.readiness ?? 'PENDING_CHECKS';
      application.stage = transition(application.stage, 'EMPLOYER_ACCEPTED');
    } else {
      intent.status = 'employer_blocked';
      intent.blockers = input.blockers ?? ['EMPLOYER_REVIEW'];
      // Employer block is adverse — the operator's recorded receipt is the human decision.
      application.stage = transition(application.stage, 'EMPLOYER_BLOCKED', { humanDecision: true });
    }
    intent.version += 1;
    await this.deps.repo.saveIntent(intent);
    application.updatedAt = now;
    application.version += 1;
    await this.deps.repo.saveApplication(application);
    await appendAudit(this.deps, { tenantId: application.tenantId, actorId: actor.membershipId, action: input.accepted ? 'placement.employer_accepted' : 'placement.employer_blocked', subjectRef: intent.id });
    return intent;
  }

  async confirmStart(actor: Actor, applicationId: string, effectiveDate: string): Promise<PlacementIntent> {
    requireCapability(actor, 'placement:approve');
    const application = requireSameTenant(actor, await this.deps.repo.getApplication(applicationId));
    if (application.stage !== 'EMPLOYER_ACCEPTED') throw validation(`Start needs an employer-accepted placement (stage is ${application.stage})`);
    const intent = await this.deps.repo.findIntentByApplication(applicationId);
    if (!intent) throw validation('No placement intent');
    if (intent.readiness !== 'READY_TO_START') throw validation('No actual start until the employer confirms READY_TO_START');
    await this.assertNoLiveAssignment(application);

    const now = this.deps.clock().toISOString();
    // Walk the verified-readiness stages to an active assignment.
    application.stage = transition(application.stage, 'EMPLOYMENT_READY');
    application.stage = transition(application.stage, 'START_CONFIRMED');
    application.stage = transition(application.stage, 'ASSIGNMENT_ACTIVE');
    intent.startConfirmedDate = effectiveDate;
    intent.version += 1;
    await this.deps.repo.saveIntent(intent);
    application.updatedAt = now;
    application.version += 1;
    await this.deps.repo.saveApplication(application);
    await appendAudit(this.deps, { tenantId: application.tenantId, actorId: actor.membershipId, action: 'placement.start_confirmed', subjectRef: intent.id, detail: { effectiveDate } });
    await appendOutbox(this.deps, { tenantId: application.tenantId, type: 'AssignmentStarted.v1', aggregateId: intent.id, aggregateVersion: intent.version, correlationId: applicationId, data: {} });
    return intent;
  }

  /** End or make available for redeployment — never an automatic redeploy/hire. */
  async transitionAssignment(actor: Actor, applicationId: string, to: 'END' | 'AVAILABLE_FOR_REDEPLOY'): Promise<Application> {
    requireCapability(actor, 'placement:approve');
    const application = requireSameTenant(actor, await this.deps.repo.getApplication(applicationId));
    application.stage = transition(application.stage, to);
    application.updatedAt = this.deps.clock().toISOString();
    application.version += 1;
    await this.deps.repo.saveApplication(application);
    await appendAudit(this.deps, { tenantId: application.tenantId, actorId: actor.membershipId, action: 'assignment.transitioned', subjectRef: application.id, detail: { to } });
    return application;
  }

  async getIntentForStaff(actor: Actor, applicationId: string): Promise<PlacementIntent | undefined> {
    requireCapability(actor, 'application:read_evidence');
    requireSameTenant(actor, await this.deps.repo.getApplication(applicationId));
    return this.deps.repo.findIntentByApplication(applicationId);
  }
}
