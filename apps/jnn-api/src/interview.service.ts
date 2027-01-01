import { Inject, Injectable } from '@nestjs/common';
import type { Actor } from './auth';
import { JNN_DEPS } from './auth';
import { requireCapability, requireSameTenant } from './access';
import type { JnnDeps } from './deps';
import { validation } from './errors';
import { appendAudit, appendOutbox } from './ledger';
import { ReviewService } from './review.service';
import { transition } from './lifecycle-util';
import type { Interview } from './review-types';
import { PRODUCT } from './types';

/**
 * Human interview scheduling (R05, R43, §14.5, R-T38). An interview may be booked ONLY from an
 * application at HUMAN_INTERVIEW_APPROVED — the signed human decision. A client or agent cannot
 * self-authorise it (they hold no interview:authorise capability), and a stale/absent approval is
 * refused. Booking moves the application to INTERVIEW_SCHEDULED.
 */
@Injectable()
export class InterviewService {
  constructor(
    @Inject(JNN_DEPS) private readonly deps: JnnDeps,
    @Inject(ReviewService) private readonly reviews: ReviewService,
  ) {}

  async schedule(
    actor: Actor,
    applicationId: string,
    input: { kind: Interview['kind']; slot: string; participants: string[] },
  ): Promise<Interview> {
    requireCapability(actor, 'interview:authorise');
    const application = requireSameTenant(actor, await this.deps.repo.getApplication(applicationId));
    if (application.stage !== 'HUMAN_INTERVIEW_APPROVED') {
      throw validation(`An interview needs a signed HUMAN_INTERVIEW_APPROVED decision (stage is ${application.stage})`);
    }
    const approving = await this.reviews.latestApprovingReview(applicationId);
    if (!approving) throw validation('No approving human decision on record');

    const interview: Interview = {
      id: this.deps.newId('interview'),
      product: PRODUCT,
      tenantId: application.tenantId,
      applicationId,
      kind: input.kind,
      status: 'scheduled',
      slot: input.slot,
      participants: input.participants,
      authorisedByReviewId: approving.id,
      createdAt: this.deps.clock().toISOString(),
      version: 1,
    };
    await this.deps.repo.createInterview(interview);
    application.stage = transition(application.stage, 'INTERVIEW_SCHEDULED');
    application.updatedAt = interview.createdAt;
    application.version += 1;
    await this.deps.repo.saveApplication(application);
    await appendAudit(this.deps, { tenantId: application.tenantId, actorId: actor.membershipId, action: 'interview.scheduled', subjectRef: interview.id, detail: { kind: input.kind } });
    await appendOutbox(this.deps, { tenantId: application.tenantId, type: 'InterviewBooked.v1', aggregateId: interview.id, aggregateVersion: 1, correlationId: applicationId, data: {} });
    return interview;
  }

  async listForStaff(actor: Actor, applicationId: string): Promise<Interview[]> {
    requireCapability(actor, 'application:read_evidence');
    requireSameTenant(actor, await this.deps.repo.getApplication(applicationId));
    return this.deps.repo.listInterviewsByApplication(applicationId);
  }
}
