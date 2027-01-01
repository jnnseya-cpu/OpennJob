import { Inject, Injectable } from '@nestjs/common';
import {
  type ApplicationStage,
  type AssessmentBlueprint,
  type AssessmentInputs,
  type CriterionMark,
  buildAssessment,
} from '@jnn/core';
import type { Actor } from './auth';
import { JNN_DEPS } from './auth';
import { requireCapability, requireSameTenant } from './access';
import type { JnnDeps } from './deps';
import { sha256 } from './envelope';
import { validation } from './errors';
import { appendAudit, appendOutbox } from './ledger';
import { MarkingService } from './marking.service';
import { transition } from './lifecycle-util';
import type { CompositeAssessment, InterviewPacket, SectionCoverage } from './review-types';
import type { RubricVersion } from './crm-types';
import type { Application } from './job-types';
import { PRODUCT } from './types';

const SECTIONS = ['CV', 'APPLICATION', 'COMPETENCY', 'BEHAVIOUR'] as const;

/**
 * Composite assessment and the pre-interview packet (R05, R41/R42, §14.5). The score is the
 * deterministic @jnn/core result built from the current criterion marks against the locked rubric.
 * Building an assessment changes no application stage (§14.7). A packet is pinned to the exact
 * marks it was built from; if the marks change afterwards the packet is stale (R42).
 */
@Injectable()
export class AssessmentService {
  constructor(
    @Inject(JNN_DEPS) private readonly deps: JnnDeps,
    @Inject(MarkingService) private readonly marking: MarkingService,
  ) {}

  private blueprintFrom(rubric: RubricVersion): AssessmentBlueprint {
    return {
      rubric_version: rubric.id,
      blueprint_version: rubric.lockedHash ?? rubric.id,
      sections: rubric.sections.map((s) => ({ section: s.section, weight: s.weight })),
      criteria: rubric.criteria.map((c) => ({ criterion_id: c.criterion_id, section: c.section, weight: c.weight })),
    };
  }

  private async loadRubric(application: Application): Promise<RubricVersion> {
    const requisition = await this.deps.repo.getRequisition(application.requisitionId);
    if (!requisition?.rubricVersionId) throw validation('Application requisition has no approved rubric');
    const rubric = await this.deps.repo.getRubric(requisition.rubricVersionId);
    if (!rubric || rubric.status !== 'approved' || !rubric.lockedHash) throw validation('Rubric is not approved/locked');
    return rubric;
  }

  /** Hash the current marks so an assessment/packet can be detected as stale when they change. */
  private async marksHash(applicationId: string): Promise<{ hash: string; marks: Record<string, CriterionMark> }> {
    const current = await this.marking.currentMarks(applicationId);
    const marks: Record<string, CriterionMark> = {};
    for (const m of current.sort((a, b) => (a.criterionId < b.criterionId ? -1 : 1))) {
      marks[m.criterionId] = m.status === 'ASSESSED' ? { status: 'ASSESSED', band: m.band, source_refs: m.sourceRefs } : { status: m.status, source_refs: m.sourceRefs };
    }
    return { hash: sha256(marks), marks };
  }

  async buildComposite(actor: Actor, applicationId: string): Promise<CompositeAssessment> {
    requireCapability(actor, 'assessment:build');
    const application = requireSameTenant(actor, await this.deps.repo.getApplication(applicationId));
    const rubric = await this.loadRubric(application);
    const blueprint = this.blueprintFrom(rubric);

    const { hash, marks } = await this.marksHash(applicationId);
    // Every blueprint criterion needs a mark; a criterion with no recorded mark is UNKNOWN, not zero.
    for (const c of blueprint.criteria) if (!marks[c.criterion_id]) marks[c.criterion_id] = { status: 'UNKNOWN', source_refs: [] };

    const inputs: AssessmentInputs = {
      assessment_id: this.deps.newId('assess'),
      tenant_id: application.tenantId,
      application_id: application.id,
      requisition_id: application.requisitionId,
      input_snapshot_hash: hash,
      marks,
    };
    const result = buildAssessment(blueprint, inputs); // validates + recomputes the score

    const prior = await this.currentAssessment(applicationId);
    const record: CompositeAssessment = {
      id: inputs.assessment_id,
      product: PRODUCT,
      tenantId: application.tenantId,
      applicationId,
      requisitionId: application.requisitionId,
      result,
      inputHash: hash,
      supersedes: prior?.id ?? null,
      createdAt: this.deps.clock().toISOString(),
      createdBy: actor.membershipId,
    };
    await this.deps.repo.createAssessment(record);
    await appendAudit(this.deps, { tenantId: application.tenantId, actorId: actor.membershipId, action: 'assessment.built', subjectRef: record.id, detail: { coverage: result.score_summary.coverage_pct, recommendation: result.recommendation } });
    await appendOutbox(this.deps, { tenantId: application.tenantId, type: 'CompositeAssessmentComputed.v1', aggregateId: record.id, aggregateVersion: 1, correlationId: applicationId, data: {} });
    return record;
  }

  /** The hash of the application's current marks — used to detect a stale packet/assessment. */
  async currentMarksHash(applicationId: string): Promise<string> {
    return (await this.marksHash(applicationId)).hash;
  }

  /** The current (non-superseded) composite assessment for an application. */
  async currentAssessment(applicationId: string): Promise<CompositeAssessment | undefined> {
    const all = await this.deps.repo.listAssessmentsByApplication(applicationId);
    const superseded = new Set(all.map((a) => a.supersedes).filter((x): x is string => x !== null));
    return all.filter((a) => !superseded.has(a.id)).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
  }

  /** Advance the application along the operational pipeline (non-decision stages only). */
  async advanceStage(actor: Actor, applicationId: string, to: ApplicationStage): Promise<Application> {
    requireCapability(actor, 'assessment:moderate');
    const application = requireSameTenant(actor, await this.deps.repo.getApplication(applicationId));
    application.stage = transition(application.stage, to); // no humanDecision: adverse stages are refused here
    application.updatedAt = this.deps.clock().toISOString();
    application.version += 1;
    await this.deps.repo.saveApplication(application);
    await appendAudit(this.deps, { tenantId: application.tenantId, actorId: actor.membershipId, action: 'application.stage_advanced', subjectRef: application.id, detail: { to } });
    return application;
  }

  async preparePacket(actor: Actor, applicationId: string): Promise<InterviewPacket> {
    requireCapability(actor, 'assessment:build');
    const application = requireSameTenant(actor, await this.deps.repo.getApplication(applicationId));
    const assessment = await this.currentAssessment(applicationId);
    if (!assessment) throw validation('No composite assessment to build a packet from');
    const { hash } = await this.marksHash(applicationId);
    if (hash !== assessment.inputHash) throw validation('Assessment is stale; rebuild the composite assessment before preparing a packet');
    if (application.stage !== 'PREINTERVIEW_PACKET_READY') throw validation(`Packet can only be prepared at PREINTERVIEW_PACKET_READY (stage is ${application.stage})`);

    const rubric = await this.loadRubric(application);
    const rows = assessment.result.criterion_results;
    const sectionCoverage: SectionCoverage[] = SECTIONS.map((section) => ({
      section,
      assessedWeight: rows.filter((r) => r.section === section && r.status === 'ASSESSED').reduce((a, r) => a + r.weight, 0),
      sectionWeight: rubric.sections.find((s) => s.section === section)?.weight ?? 0,
    }));
    const unknowns = rows.filter((r) => r.status !== 'ASSESSED').map((r) => `${r.criterion_id}: ${r.status}`);
    const concerns = rows.filter((r) => r.status === 'ASSESSED' && r.band === 0).map((r) => `${r.criterion_id}: reviewed zero`);
    const questions = rows
      .filter((r) => r.status !== 'ASSESSED' || r.band !== null)
      .map((r) => (r.status === 'ASSESSED' ? `Explore the evidence behind ${r.criterion_id}` : `Clarify evidence for ${r.criterion_id}`));

    const packet: InterviewPacket = {
      id: this.deps.newId('packet'),
      product: PRODUCT,
      tenantId: application.tenantId,
      applicationId,
      requisitionId: application.requisitionId,
      assessmentId: assessment.id,
      inputHash: assessment.inputHash,
      recommendation: assessment.result.recommendation,
      scoreSummary: assessment.result.score_summary,
      sectionCoverage,
      unknownsAndContradictions: [...unknowns, ...concerns],
      availabilityNote: 'Availability and pay basis confirmed separately from merit.',
      proposedQuestions: questions,
      createdAt: this.deps.clock().toISOString(),
      createdBy: actor.membershipId,
    };
    await this.deps.repo.createPacket(packet);
    // Packet readiness moves the application into the human review queue.
    application.stage = transition(application.stage, 'HUMAN_REVIEW_PENDING');
    application.updatedAt = packet.createdAt;
    application.version += 1;
    await this.deps.repo.saveApplication(application);
    await appendOutbox(this.deps, { tenantId: application.tenantId, type: 'InterviewRecommendationPrepared.v1', aggregateId: packet.id, aggregateVersion: 1, correlationId: applicationId, data: {} });
    return packet;
  }

  async currentPacket(applicationId: string): Promise<InterviewPacket | undefined> {
    return (await this.deps.repo.listPacketsByApplication(applicationId)).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
  }

  async getAssessmentForStaff(actor: Actor, applicationId: string): Promise<CompositeAssessment | undefined> {
    requireCapability(actor, 'application:read_evidence');
    requireSameTenant(actor, await this.deps.repo.getApplication(applicationId));
    return this.currentAssessment(applicationId);
  }
}
