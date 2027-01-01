import { Inject, Injectable } from '@nestjs/common';
import type { CriterionSection, CriterionStatus, SourceRef } from '@jnn/core';
import type { Actor } from './auth';
import { JNN_DEPS } from './auth';
import { requireCapability, requireSameTenant } from './access';
import type { JnnDeps } from './deps';
import { notFound, validation } from './errors';
import { appendAudit, appendOutbox } from './ledger';
import { OBJECTIVE_ITEM_TYPES, type CriterionMarkRecord, type ItemVersion } from './studio-types';
import { PRODUCT } from './types';

interface ItemResult {
  criterionId: string;
  status: CriterionStatus;
  band: number | null;
  sourceRefs: SourceRef[];
}

/**
 * Deterministic objective marking and immutable human moderation (R04, R41, §14.4, R-T36).
 *
 *  - Objective items are graded server-side against the frozen key: correct → band 4, a reviewed
 *    wrong answer → band 0 (a verified zero), an unanswered item → UNKNOWN (never zero).
 *  - Open responses are left PENDING_MARK with an agent proposal that cites the actual response;
 *    a human marker confirms the band. A proposal can never name a criterion outside the rubric.
 *  - A human amendment appends a new mark that supersedes the prior one; nothing is mutated in
 *    place (R-T39). The answer key is read only here, server-side, never returned to anyone.
 */
@Injectable()
export class MarkingService {
  constructor(@Inject(JNN_DEPS) private readonly deps: JnnDeps) {}

  private gradeObjective(item: ItemVersion, value: string | undefined): { status: CriterionStatus; band: number | null } {
    if (value === undefined || value.trim() === '') return { status: 'UNKNOWN', band: null }; // not answered → not zero
    const key = item.answerKey;
    if (!key) return { status: 'PENDING_MARK', band: null };
    if (item.type === 'NUMERIC') {
      const num = Number(value);
      if (Number.isNaN(num)) return { status: 'UNKNOWN', band: null };
      const tol = key.numericTolerance ?? 0;
      return Math.abs(num - (key.numericValue ?? 0)) <= tol ? { status: 'ASSESSED', band: 4 } : { status: 'ASSESSED', band: 0 };
    }
    const correct = new Set(key.correctOptionIds ?? []);
    const given = new Set(value.split(',').map((s) => s.trim()).filter(Boolean));
    const equal = given.size === correct.size && [...given].every((g) => correct.has(g));
    return equal ? { status: 'ASSESSED', band: 4 } : { status: 'ASSESSED', band: 0 };
  }

  async markAttempt(actor: Actor, attemptId: string): Promise<CriterionMarkRecord[]> {
    requireCapability(actor, 'mark:auto');
    const attempt = await this.deps.repo.getAttempt(attemptId);
    if (!attempt) throw notFound('Attempt not found');
    requireSameTenant(actor, attempt);
    if (attempt.status !== 'submitted') throw validation('Only a submitted attempt can be marked');
    const form = await this.deps.repo.getForm(attempt.formVersionId);
    if (!form) throw notFound('Form not found');

    const latest = new Map<string, string>();
    for (const r of attempt.responses) latest.set(r.itemId, r.value); // last revision wins

    const itemResults: ItemResult[] = [];
    for (const itemId of form.itemIds) {
      const item = await this.deps.repo.getItem(itemId);
      if (!item) continue;
      const value = latest.get(itemId);
      const ref: SourceRef = { revision_id: attempt.id, locator: `item:${item.id}` };
      if (OBJECTIVE_ITEM_TYPES.includes(item.type)) {
        const graded = this.gradeObjective(item, value);
        itemResults.push({ criterionId: item.criterionId, status: graded.status, band: graded.band, sourceRefs: graded.status === 'ASSESSED' ? [ref] : [] });
      } else {
        // Open response: an agent may only PROPOSE; a human confirms. Cites the real response only.
        itemResults.push({ criterionId: item.criterionId, status: value ? 'PENDING_MARK' : 'UNKNOWN', band: null, sourceRefs: value ? [ref] : [] });
      }
    }

    // Aggregate item results to one mark per criterion: PENDING_MARK wins, then a genuine mark,
    // else UNKNOWN. Averaged bands round to the nearest whole band (deterministic).
    const byCriterion = new Map<string, ItemResult[]>();
    for (const r of itemResults) byCriterion.set(r.criterionId, [...(byCriterion.get(r.criterionId) ?? []), r]);

    const created: CriterionMarkRecord[] = [];
    for (const [criterionId, results] of byCriterion) {
      const section = await this.sectionOf(attempt.tenantId, form.requisitionId, criterionId);
      let status: CriterionStatus;
      let band: number | null = null;
      let refs: SourceRef[] = [];
      if (results.some((r) => r.status === 'PENDING_MARK')) {
        status = 'PENDING_MARK';
        refs = results.flatMap((r) => r.sourceRefs);
      } else {
        const assessed = results.filter((r) => r.status === 'ASSESSED' && typeof r.band === 'number');
        if (assessed.length === 0) {
          status = 'UNKNOWN';
        } else {
          status = 'ASSESSED';
          band = Math.round(assessed.reduce((a, r) => a + (r.band ?? 0), 0) / assessed.length);
          refs = assessed.flatMap((r) => r.sourceRefs);
        }
      }
      created.push(await this.appendMark(actor, attempt.applicationId, criterionId, section, status, band, status === 'PENDING_MARK' ? 'agent_proposed' : 'objective_auto', refs, null));
    }
    await appendOutbox(this.deps, { tenantId: attempt.tenantId, type: 'AssessmentMarked.v1', aggregateId: attempt.id, aggregateVersion: attempt.version, correlationId: attempt.applicationId, data: { criteria: created.length } });
    return created;
  }

  /** A human marker (or evidence reviewer) confirms or amends a criterion mark. Immutable supersede. */
  async moderate(
    actor: Actor,
    applicationId: string,
    input: { criterionId: string; status: CriterionStatus; band?: number | null; reason: string; sourceRefs?: SourceRef[] },
  ): Promise<CriterionMarkRecord> {
    requireCapability(actor, 'assessment:moderate');
    const application = requireSameTenant(actor, await this.deps.repo.getApplication(applicationId));
    const section = await this.sectionOf(actor.tenantId, application.requisitionId, input.criterionId);

    if (input.status === 'ASSESSED') {
      if (typeof input.band !== 'number' || input.band < 0 || input.band > 4) throw validation('An assessed criterion needs a band 0–4');
      if (!input.sourceRefs || input.sourceRefs.length === 0) throw validation('An assessed criterion needs at least one evidence source (unknown is not zero)');
    } else if (input.band !== undefined && input.band !== null) {
      throw validation('Only an assessed criterion may carry a band');
    }

    const current = await this.currentMarkFor(applicationId, input.criterionId);
    return this.appendMark(
      actor,
      applicationId,
      input.criterionId,
      section,
      input.status,
      input.status === 'ASSESSED' ? (input.band as number) : null,
      'human',
      input.sourceRefs ?? [],
      current?.id ?? null,
      input.reason,
    );
  }

  private async sectionOf(tenantId: string, requisitionId: string, criterionId: string): Promise<CriterionSection> {
    const requisition = await this.deps.repo.getRequisition(requisitionId);
    if (!requisition || requisition.tenantId !== tenantId || !requisition.rubricVersionId) throw validation('Requisition/rubric not found for marking');
    const rubric = await this.deps.repo.getRubric(requisition.rubricVersionId);
    const criterion = rubric?.criteria.find((c) => c.criterion_id === criterionId);
    if (!criterion) throw validation('Mark names a criterion that is not in the rubric'); // reject invented criterion (R-T36)
    return criterion.section;
  }

  private async appendMark(
    actor: Actor,
    applicationId: string,
    criterionId: string,
    section: CriterionSection,
    status: CriterionStatus,
    band: number | null,
    method: CriterionMarkRecord['method'],
    sourceRefs: SourceRef[],
    supersedes: string | null,
    reason: string | null = null,
  ): Promise<CriterionMarkRecord> {
    const mark: CriterionMarkRecord = {
      id: this.deps.newId('mark'),
      product: PRODUCT,
      tenantId: actor.tenantId,
      applicationId,
      criterionId,
      section,
      status,
      band,
      method,
      sourceRefs,
      reason,
      supersedes,
      createdAt: this.deps.clock().toISOString(),
      createdBy: actor.membershipId,
    };
    await this.deps.repo.createMark(mark);
    await appendAudit(this.deps, { tenantId: actor.tenantId, actorId: actor.membershipId, action: supersedes ? 'mark.amended' : 'mark.recorded', subjectRef: mark.id, detail: { criterionId, status, method } });
    return mark;
  }

  /** Staff read of an application's current marks, capability- and tenant-scoped. */
  async listMarksForStaff(actor: Actor, applicationId: string): Promise<CriterionMarkRecord[]> {
    requireCapability(actor, 'application:read_evidence');
    requireSameTenant(actor, await this.deps.repo.getApplication(applicationId));
    return this.currentMarks(applicationId);
  }

  /** The current (non-superseded) mark for each criterion on an application. */
  async currentMarks(applicationId: string): Promise<CriterionMarkRecord[]> {
    const all = await this.deps.repo.listMarksByApplication(applicationId);
    const superseded = new Set(all.map((m) => m.supersedes).filter((x): x is string => x !== null));
    const current = all.filter((m) => !superseded.has(m.id));
    // If two marks for the same criterion are both un-superseded (shouldn't happen), keep the newest.
    const byCriterion = new Map<string, CriterionMarkRecord>();
    for (const m of current.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))) byCriterion.set(m.criterionId, m);
    return [...byCriterion.values()];
  }

  private async currentMarkFor(applicationId: string, criterionId: string): Promise<CriterionMarkRecord | undefined> {
    return (await this.currentMarks(applicationId)).find((m) => m.criterionId === criterionId);
  }
}
