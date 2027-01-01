import { Inject, Injectable } from '@nestjs/common';
import type { Actor } from './auth';
import { JNN_DEPS } from './auth';
import { requireCapability, requireSameTenant } from './access';
import type { JnnDeps } from './deps';
import { sha256 } from './envelope';
import { notFound, validation } from './errors';
import { appendAudit, appendOutbox } from './ledger';
import { FIRST_PARTY_CHANNEL } from './ports';
import type { Job, JobChannel, WorkMode } from './job-types';
import { PRODUCT } from './types';

/** The public shape of a job — what an unauthenticated candidate sees. No tenant, no internal refs. */
export interface PublicJobView {
  jobId: string;
  roleTitle: string;
  summary: string;
  location: string;
  workMode: WorkMode;
  contractType: string;
  advertisedRate: Job['advertisedRate'];
  recruiterCompany: string;
  status: Job['status'];
  publishedAt: string;
}

/**
 * Publishing and the public job board (R03, §3.2, R-T04/R-T05).
 *
 * A job is a frozen snapshot of an approved requisition + locked rubric. Publishing is
 * idempotent on (requisition, frozen revision): the same job/revision yields ONE listing.
 * External channels are NOT-CONNECTED, so they report UNKNOWN and are reconciled manually —
 * never a fabricated "posted". A closed job leaves the public board at once.
 */
@Injectable()
export class JobService {
  constructor(@Inject(JNN_DEPS) private readonly deps: JnnDeps) {}

  private publicView(job: Job): PublicJobView {
    return {
      jobId: job.id,
      roleTitle: job.roleTitle,
      summary: job.summary,
      location: job.location,
      workMode: job.workMode,
      contractType: job.contractType,
      advertisedRate: job.advertisedRate,
      recruiterCompany: job.recruiterCompany,
      status: job.status,
      publishedAt: job.publishedAt,
    };
  }

  async publish(
    actor: Actor,
    requisitionId: string,
    input: { summary: string; location: string; workMode: WorkMode; contractType: string; channels?: string[] },
  ): Promise<Job> {
    requireCapability(actor, 'job:publish');
    const requisition = requireSameTenant(actor, await this.deps.repo.getRequisition(requisitionId));
    if (requisition.status !== 'approved') throw validation('Requisition must be approved before publishing');
    if (!requisition.rubricVersionId) throw validation('Requisition has no approved rubric pinned');
    const rubric = await this.deps.repo.getRubric(requisition.rubricVersionId);
    if (!rubric || rubric.status !== 'approved' || !rubric.lockedHash) throw validation('Pinned rubric is not approved/locked');

    const frozenHash = sha256({
      requisitionId: requisition.id,
      roleTitle: requisition.roleTitle,
      requirements: requisition.requirements,
      advertisedRate: requisition.advertisedRate,
      payBasis: requisition.payBasis,
      rubricLockedHash: rubric.lockedHash,
    });

    const requested = [FIRST_PARTY_CHANNEL, ...(input.channels ?? [])];
    const channels = [...new Set(requested)];

    // Idempotent: the same requisition revision yields ONE listing (R-T05).
    const existing = await this.deps.repo.findJobByRevision(requisition.id, frozenHash);
    if (existing) {
      let changed = false;
      for (const channel of channels) {
        if (!existing.channels.some((c) => c.channel === channel)) {
          const result = await this.deps.jobBoard.publish({ jobId: existing.id, channel, newReceiptRef: () => this.deps.newId('receipt') });
          existing.channels.push(result);
          changed = true;
        }
      }
      if (changed) {
        existing.version += 1;
        await this.deps.repo.saveJob(existing);
      }
      return existing;
    }

    const jobId = this.deps.newId('job');
    const channelResults: JobChannel[] = [];
    for (const channel of channels) {
      channelResults.push(await this.deps.jobBoard.publish({ jobId, channel, newReceiptRef: () => this.deps.newId('receipt') }));
    }
    const now = this.deps.clock().toISOString();
    const job: Job = {
      id: jobId,
      product: PRODUCT,
      tenantId: actor.tenantId,
      requisitionId: requisition.id,
      rubricVersionId: rubric.id,
      frozenHash,
      roleTitle: requisition.roleTitle,
      summary: input.summary,
      location: input.location,
      workMode: input.workMode,
      contractType: input.contractType,
      advertisedRate: requisition.advertisedRate,
      recruiterCompany: 'JNN Workforce Solutions',
      status: 'live',
      channels: channelResults,
      publishedAt: now,
      closedAt: null,
      closeReason: null,
      version: 1,
    };
    await this.deps.repo.createJob(job);
    await appendAudit(this.deps, {
      tenantId: actor.tenantId,
      actorId: actor.membershipId,
      action: 'job.published',
      subjectRef: job.id,
      detail: { frozenHash, channels: channels.length, externalConnected: this.deps.jobBoard.externalConnected },
    });
    await appendOutbox(this.deps, {
      tenantId: actor.tenantId,
      type: 'JobPublished.v1',
      aggregateId: job.id,
      aggregateVersion: job.version,
      correlationId: requisition.id,
      data: { requisitionId: requisition.id },
    });
    return job;
  }

  async close(actor: Actor, jobId: string, reason: string): Promise<Job> {
    requireCapability(actor, 'job:publish');
    const job = requireSameTenant(actor, await this.deps.repo.getJob(jobId));
    const updated: JobChannel[] = [];
    let unconfirmed = false;
    for (const c of job.channels) {
      const result = await this.deps.jobBoard.close({ jobId: job.id, channel: c.channel });
      if (result.status === 'unknown') unconfirmed = true;
      updated.push(result);
    }
    job.channels = updated;
    job.status = 'closed';
    job.closedAt = this.deps.clock().toISOString();
    job.closeReason = reason;
    job.version += 1;
    await this.deps.repo.saveJob(job);
    await appendAudit(this.deps, {
      tenantId: actor.tenantId,
      actorId: actor.membershipId,
      // If a channel could not confirm closure, this is flagged for manual reconciliation (R-T05).
      action: unconfirmed ? 'job.close_unconfirmed' : 'job.closed',
      subjectRef: job.id,
      detail: { unconfirmedChannel: unconfirmed },
    });
    return job;
  }

  async getForStaff(actor: Actor, jobId: string): Promise<Job> {
    requireCapability(actor, 'job:publish');
    return requireSameTenant(actor, await this.deps.repo.getJob(jobId));
  }

  /** Public board: live jobs only, with simple non-personalised filters (no profile, no exclusion). */
  async searchPublic(filters: { role?: string; location?: string; workMode?: WorkMode; contractType?: string; q?: string }): Promise<PublicJobView[]> {
    const live = await this.deps.repo.listLiveJobs();
    const match = (hay: string, needle?: string): boolean => !needle || hay.toLowerCase().includes(needle.toLowerCase());
    // A remote role matches a location filter too — attendance is not required, so location never excludes it.
    const locationOk = (j: Job): boolean => !filters.location || j.workMode === 'REMOTE' || match(j.location, filters.location);
    const keywordOk = (j: Job): boolean => !filters.q || match(`${j.roleTitle} ${j.summary}`, filters.q);
    return live
      .filter(
        (j) =>
          match(j.roleTitle, filters.role) &&
          locationOk(j) &&
          (!filters.workMode || j.workMode === filters.workMode) &&
          match(j.contractType, filters.contractType) &&
          keywordOk(j),
      )
      .map((j) => this.publicView(j));
  }

  async getPublic(jobId: string): Promise<PublicJobView> {
    const job = await this.deps.repo.getJob(jobId);
    // A closed or missing job is not shown on the public board (R-T04/R-T41).
    if (!job || job.status !== 'live') throw notFound('Job not found');
    return this.publicView(job);
  }

  /** Internal lookup used by the application intake (candidate-facing), returns the live job or 404. */
  async requireLiveJob(jobId: string): Promise<Job> {
    const job = await this.deps.repo.getJob(jobId);
    if (!job || job.status !== 'live') throw notFound('Job not found');
    return job;
  }
}
