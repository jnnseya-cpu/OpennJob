import { Inject, Injectable } from '@nestjs/common';
import type { ApplicationStage } from '@jnn/core';
import { JNN_DEPS } from './auth';
import type { Actor } from './auth';
import { requireSameTenant } from './access';
import type { JnnDeps } from './deps';
import { forbidden, notFound, validation } from './errors';
import { IdentityService } from './identity.service';
import { JobService } from './job.service';
import { appendAudit, appendOutbox } from './ledger';
import { transition } from './lifecycle-util';
import type { Application, ApplicationIntakeMode } from './job-types';
import type { Session } from './types';
import { PRODUCT } from './types';

/**
 * Candidate application intake (R03, §3.2, R-T06/R-T27/R-T30).
 *
 * Applying requires a signed-in shared account; JNN provisions the candidate membership on this
 * first authenticated application (R31). There is NO payment, credit check or wallet read
 * anywhere in this path (R-T27). A candidate may apply in full or via an accessible/assisted
 * route (R-T06); a CV is not required at intake. A second application to the same job returns
 * the SAME record — never a silent overwrite, never a duplicate (R-T30).
 */
@Injectable()
export class ApplicationService {
  constructor(
    @Inject(JNN_DEPS) private readonly deps: JnnDeps,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(JobService) private readonly jobs: JobService,
  ) {}

  async apply(
    session: Session,
    jobId: string,
    input: { intakeMode: ApplicationIntakeMode; acceptTerms: boolean; accessibilitySupport?: boolean },
  ): Promise<Application> {
    const job = await this.jobs.requireLiveJob(jobId);
    if (!input.acceptTerms) throw validation('Terms and the privacy notice must be accepted to apply');

    // Provision (idempotently) the candidate membership for the job's tenant and bind the session.
    const membership = await this.identity.provisionCandidate(session, job.tenantId, input.acceptTerms);

    // No silent overwrite: an existing application for this job is returned unchanged (R-T30).
    const existing = await this.deps.repo.findApplicationBySubjectAndJob(session.subject, job.id);
    if (existing) return existing;

    const now = this.deps.clock().toISOString();
    const application: Application = {
      id: this.deps.newId('app'),
      product: PRODUCT,
      tenantId: job.tenantId,
      jobId: job.id,
      requisitionId: job.requisitionId,
      subject: session.subject,
      membershipId: membership.id,
      stage: 'DRAFT',
      intakeMode: input.intakeMode,
      accessibilitySupportRequested: input.accessibilitySupport ?? false,
      noticeVersion: this.deps.config.noticeVersion,
      uploadTokenRef: this.deps.newId('receipt'),
      receiptRef: this.deps.newId('receipt'),
      submittedAt: null,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };
    await this.deps.repo.createApplication(application);
    await appendAudit(this.deps, {
      tenantId: job.tenantId,
      actorId: membership.id,
      action: input.accessibilitySupport ? 'application.created_with_accessibility_request' : 'application.created',
      subjectRef: application.id,
      detail: { jobId: job.id, intakeMode: input.intakeMode },
    });
    return application;
  }

  /** Submit a draft application: DRAFT → SUBMITTED via the shared lifecycle (no skipping). */
  async submit(session: Session, applicationId: string): Promise<Application> {
    const application = await this.requireOwn(session.subject, applicationId);
    const next: ApplicationStage = 'SUBMITTED';
    application.stage = transition(application.stage, next); // 422 on an illegal transition

    application.submittedAt = this.deps.clock().toISOString();
    application.updatedAt = application.submittedAt;
    application.version += 1;
    await this.deps.repo.saveApplication(application);
    await appendAudit(this.deps, { tenantId: application.tenantId, actorId: application.membershipId, action: 'application.submitted', subjectRef: application.id });
    await appendOutbox(this.deps, {
      tenantId: application.tenantId,
      type: 'ApplicationSubmitted.v1',
      aggregateId: application.id,
      aggregateVersion: application.version,
      correlationId: application.jobId,
      data: { jobId: application.jobId },
    });
    return application;
  }

  async listOwn(subject: string): Promise<Application[]> {
    return this.deps.repo.listApplicationsBySubject(subject);
  }

  async getOwn(subject: string, applicationId: string): Promise<Application> {
    return this.requireOwn(subject, applicationId);
  }

  /** Staff read of an application within their tenant (recruiter/ops/independent reviewer). */
  async getForStaff(actor: Actor, applicationId: string): Promise<Application> {
    return requireSameTenant(actor, await this.deps.repo.getApplication(applicationId));
  }

  private async requireOwn(subject: string, applicationId: string): Promise<Application> {
    const application = await this.deps.repo.getApplication(applicationId);
    if (!application) throw notFound('Application not found');
    if (application.subject !== subject) throw forbidden('Not found'); // scope-safe
    return application;
  }
}
