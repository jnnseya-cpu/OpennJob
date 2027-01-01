import { Inject, Injectable } from '@nestjs/common';
import { flagProhibitedCriteria, type ApplicationStage } from '@jnn/core';
import type { Actor } from './auth';
import { JNN_DEPS } from './auth';
import { requireCapability, requireSameTenant } from './access';
import type { JnnDeps } from './deps';
import { conflict, staleVersion, validation } from './errors';
import { appendAudit, appendOutbox } from './ledger';
import { AssessmentService } from './assessment.service';
import { transition } from './lifecycle-util';
import type { HumanReviewRecord, ReviewDecision } from './review-types';
import { PRODUCT } from './types';

export interface ReviewQueueEntry {
  applicationId: string;
  jobId: string;
  stage: ApplicationStage;
  createdAt: string;
  accessibilitySupportRequested: boolean;
}

/**
 * The human review gate (R05, R42, §14.5). A documented human decision is the ONLY thing that
 * moves an application to an interview, an offer, or a non-progression. The queue covers every
 * open application and is ordered by age, never by score (no ranking cut-off, no hidden filter).
 * A decision must cite a current, matching packet and a substantive reason; a reason that names a
 * prohibited/unrelated criterion is refused (R-T40). There is no client or agent bypass.
 */
@Injectable()
export class ReviewService {
  constructor(
    @Inject(JNN_DEPS) private readonly deps: JnnDeps,
    @Inject(AssessmentService) private readonly assessments: AssessmentService,
  ) {}

  /** Every open application in the tenant's review stages, oldest first (age, not score). */
  async queue(actor: Actor): Promise<ReviewQueueEntry[]> {
    requireCapability(actor, 'review:decide');
    const reviewStages: ApplicationStage[] = ['HUMAN_REVIEW_PENDING', 'HUMAN_WAITLIST', 'HUMAN_FOLLOWUP'];
    const apps = await this.deps.repo.listApplicationsByTenant(actor.tenantId);
    return apps
      .filter((a) => reviewStages.includes(a.stage))
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))
      .map((a) => ({ applicationId: a.id, jobId: a.jobId, stage: a.stage, createdAt: a.createdAt, accessibilitySupportRequested: a.accessibilitySupportRequested }));
  }

  async decide(
    actor: Actor,
    applicationId: string,
    input: { decision: ReviewDecision; reason: string; packetId: string; packetInputHash: string; expectedVersion: number },
  ): Promise<HumanReviewRecord> {
    requireCapability(actor, 'review:decide');
    const application = requireSameTenant(actor, await this.deps.repo.getApplication(applicationId));

    // Optimistic concurrency: the decision is on the exact application version the reviewer saw.
    if (application.version !== input.expectedVersion) throw staleVersion(`Application has moved on (expected v${input.expectedVersion}, now v${application.version})`);

    // The decision must reference the current, matching packet (no stale packet version, R-T38).
    const packet = await this.deps.repo.getPacket(input.packetId);
    if (!packet || packet.applicationId !== applicationId) throw validation('Packet not found for this application');
    const current = await this.assessments.currentPacket(applicationId);
    if (!current || current.id !== packet.id) throw conflict('A newer packet exists; re-read it before deciding');
    if (packet.inputHash !== input.packetInputHash) throw conflict('Packet has changed since it was read');
    // The packet must still reflect the current evidence: a mark changed since means it is stale.
    if (packet.inputHash !== (await this.assessments.currentMarksHash(applicationId))) throw conflict('Evidence has changed since this packet; rebuild the assessment and packet');

    // A reason that invokes a prohibited/unrelated criterion is a biased instruction (R-T40).
    const flags = flagProhibitedCriteria([{ criterion_id: 'decision_reason', text: input.reason }]);
    if (flags.length > 0) throw validation('The decision reason invokes a prohibited or unrelated criterion', flags.map((f) => ({ field: 'reason', message: `${f.category}: ${f.term}` })));

    const from = application.stage;
    // The lifecycle decides which decisions are valid at this stage, and forces a recorded human
    // decision for any adverse outcome.
    application.stage = transition(from, input.decision, { humanDecision: true });

    const priorReviews = await this.deps.repo.listReviewsByApplication(applicationId);
    const priorLatest = priorReviews.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
    const review: HumanReviewRecord = {
      id: this.deps.newId('review'),
      product: PRODUCT,
      tenantId: application.tenantId,
      applicationId,
      reviewerId: actor.membershipId,
      fromStage: from,
      decision: input.decision,
      reason: input.reason,
      packetId: packet.id,
      packetInputHash: packet.inputHash,
      supersedes: priorLatest?.id ?? null,
      createdAt: this.deps.clock().toISOString(),
    };
    await this.deps.repo.createReview(review);
    application.updatedAt = review.createdAt;
    application.version += 1;
    await this.deps.repo.saveApplication(application);
    await appendAudit(this.deps, { tenantId: application.tenantId, actorId: actor.membershipId, action: 'review.decided', subjectRef: review.id, detail: { decision: input.decision, from } });
    await appendOutbox(this.deps, { tenantId: application.tenantId, type: 'HumanInterviewDecisionRecorded.v1', aggregateId: review.id, aggregateVersion: 1, correlationId: applicationId, data: { decision: input.decision } });
    return review;
  }

  async listDecisions(actor: Actor, applicationId: string): Promise<HumanReviewRecord[]> {
    requireCapability(actor, 'application:read_evidence');
    requireSameTenant(actor, await this.deps.repo.getApplication(applicationId));
    return (await this.deps.repo.listReviewsByApplication(applicationId)).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  }

  async latestApprovingReview(applicationId: string): Promise<HumanReviewRecord | undefined> {
    return (await this.deps.repo.listReviewsByApplication(applicationId))
      .filter((r) => r.decision === 'HUMAN_INTERVIEW_APPROVED')
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
  }
}
