import { Inject, Injectable } from '@nestjs/common';
import type { ApplicationStage } from '@jnn/core';
import type { Actor } from './auth';
import { JNN_DEPS } from './auth';
import { requireCapability } from './access';
import type { JnnDeps } from './deps';

export interface PilotReport {
  tenantId: string;
  /** Frozen cut-off for these authoritative counts (§10, R30/R45). */
  cutoff: string;
  distinctCandidates: number;
  applications: number;
  applicationsByStage: Record<string, number>;
  inReview: number;
  oldestReviewAgeMs: number | null;
  interviewsApproved: number;
  offersAccepted: number;
  /** A placement intent exists (handed off) — distinct from an actually deployed worker. */
  placementsInProgress: number;
  /** Actually deployed workers: assignments that have started (never estimated as a fact). */
  deployedWorkers: number;
  /** A hard invariant, surfaced in every report: JNN never bills a work seeker. */
  applicantBillingEver: false;
}

/**
 * Pilot KPI reporting (R06, R30/R45, §10). Counts are frozen to a cut-off and kept strictly
 * separate: candidates, applications, placements-in-progress and actually-deployed workers are
 * different numbers and are never conflated. No protected-characteristic targeting, no score
 * ranking, and no applicant billing — ever.
 */
@Injectable()
export class ReportingService {
  constructor(@Inject(JNN_DEPS) private readonly deps: JnnDeps) {}

  async pilotReport(actor: Actor): Promise<PilotReport> {
    requireCapability(actor, 'audit:read');
    const cutoff = this.deps.clock().toISOString();
    const apps = await this.deps.repo.listApplicationsByTenant(actor.tenantId);

    const byStage: Record<string, number> = {};
    for (const a of apps) byStage[a.stage] = (byStage[a.stage] ?? 0) + 1;
    const count = (...stages: ApplicationStage[]): number => apps.filter((a) => stages.includes(a.stage)).length;

    const reviewStages: ApplicationStage[] = ['HUMAN_REVIEW_PENDING', 'HUMAN_WAITLIST', 'HUMAN_FOLLOWUP'];
    const inReviewApps = apps.filter((a) => reviewStages.includes(a.stage));
    const now = this.deps.clock().getTime();
    const oldestReviewAgeMs = inReviewApps.length === 0 ? null : Math.max(...inReviewApps.map((a) => now - Date.parse(a.createdAt)));

    return {
      tenantId: actor.tenantId,
      cutoff,
      distinctCandidates: new Set(apps.map((a) => a.subject)).size,
      applications: apps.length,
      applicationsByStage: byStage,
      inReview: inReviewApps.length,
      oldestReviewAgeMs,
      interviewsApproved: count('HUMAN_INTERVIEW_APPROVED', 'INTERVIEW_SCHEDULED', 'HUMAN_INTERVIEW_COMPLETED', 'INTERVIEW_SCORECARD_REVIEW'),
      offersAccepted: count('ACCEPTED', 'PLACEMENT_HANDOFF_PENDING', 'EMPLOYER_ACCEPTED', 'EMPLOYMENT_READY', 'START_CONFIRMED', 'ASSIGNMENT_ACTIVE', 'AVAILABLE_FOR_REDEPLOY', 'END'),
      placementsInProgress: count('PLACEMENT_HANDOFF_PENDING', 'EMPLOYER_ACCEPTED', 'EMPLOYMENT_READY', 'START_CONFIRMED'),
      deployedWorkers: count('ASSIGNMENT_ACTIVE', 'AVAILABLE_FOR_REDEPLOY'),
      applicantBillingEver: false,
    };
  }
}
