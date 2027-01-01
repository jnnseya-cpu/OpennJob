import { Inject, Injectable } from '@nestjs/common';
import type { Actor } from './auth';
import { JNN_DEPS } from './auth';
import { requireCapability, requireSameTenant } from './access';
import type { JnnDeps } from './deps';
import { sha256 } from './envelope';
import { forbidden, notFound, validation } from './errors';
import { appendAudit, appendOutbox } from './ledger';
import type { Attempt, ItemType, TestAssignment } from './studio-types';

import { PRODUCT } from './types';

/** A single item as the candidate sees it — NO answer key, NO marking anchors (R-T33). */
export interface CandidateItemView {
  itemId: string;
  type: ItemType;
  prompt: string;
  options: { id: string; label: string }[];
}

export interface CandidateAttemptView {
  attemptId: string;
  assignmentId: string;
  status: Attempt['status'];
  items: CandidateItemView[];
  responses: { itemId: string; value: string; revision: number }[];
  submittedAt: string | null;
}

/**
 * Assessment delivery (R04, R39, §14.4). Staff assign an approved, frozen form; the candidate's
 * attempt is pinned to that form hash and a deterministic seed. Question order is frozen per attempt;
 * resume does not re-seed (R-T32). Responses are immutable revisions; submit is idempotent and
 * produces one frozen completed response. The candidate payload never contains an answer key (R-T33).
 */
@Injectable()
export class AssessmentDeliveryService {
  constructor(@Inject(JNN_DEPS) private readonly deps: JnnDeps) {}

  async assign(actor: Actor, applicationId: string, formVersionId: string, input: { dueAt?: string; accommodationCaseId?: string }): Promise<TestAssignment> {
    requireCapability(actor, 'test:assign');
    const application = requireSameTenant(actor, await this.deps.repo.getApplication(applicationId));
    const form = requireSameTenant(actor, await this.deps.repo.getForm(formVersionId));
    if (form.status !== 'approved' || !form.lockedHash) throw validation('Only an approved, frozen form may be assigned');
    if (form.requisitionId !== application.requisitionId) throw validation('Form and application belong to different requisitions');

    const seed = sha256({ applicationId, formVersionId }); // deterministic, stable across resume
    const assignment: TestAssignment = {
      id: this.deps.newId('assign'),
      product: PRODUCT,
      tenantId: actor.tenantId,
      applicationId,
      formVersionId,
      formHash: form.lockedHash,
      seed,
      status: 'assigned',
      dueAt: input.dueAt ?? null,
      accommodationCaseId: input.accommodationCaseId ?? null,
      attemptLimit: form.attemptLimit,
      version: 1,
    };
    await this.deps.repo.createAssignment(assignment);
    await appendAudit(this.deps, { tenantId: actor.tenantId, actorId: actor.membershipId, action: 'test.assigned', subjectRef: assignment.id, detail: { applicationId, formHash: form.lockedHash } });
    await appendOutbox(this.deps, { tenantId: actor.tenantId, type: 'TestAssigned.v1', aggregateId: assignment.id, aggregateVersion: 1, correlationId: applicationId, data: { formVersionId } });
    return assignment;
  }

  /** Deterministic server-side order from the seed — frozen per attempt, identical on resume. */
  private orderedItemIds(itemIds: string[], seed: string): string[] {
    return [...itemIds].sort((a, b) => (sha256(seed + a) < sha256(seed + b) ? -1 : 1));
  }

  private async requireOwnedAssignment(subject: string, assignmentId: string): Promise<TestAssignment> {
    const assignment = await this.deps.repo.getAssignment(assignmentId);
    if (!assignment) throw notFound('Assignment not found');
    const application = await this.deps.repo.getApplication(assignment.applicationId);
    if (!application || application.subject !== subject) throw forbidden('Not found'); // scope-safe (R-T33)
    return assignment;
  }

  private async requireOwnedAttempt(subject: string, attemptId: string): Promise<Attempt> {
    const attempt = await this.deps.repo.getAttempt(attemptId);
    if (!attempt) throw notFound('Attempt not found');
    const application = await this.deps.repo.getApplication(attempt.applicationId);
    if (!application || application.subject !== subject) throw forbidden('Not found');
    return attempt;
  }

  async startOrResume(subject: string, assignmentId: string): Promise<Attempt> {
    const assignment = await this.requireOwnedAssignment(subject, assignmentId);
    const existing = await this.deps.repo.findAttemptByAssignment(assignmentId);
    if (existing) {
      // Resume: same seed, same form, no re-seed (R-T32).
      if (existing.status === 'paused') {
        existing.status = 'in_progress';
        existing.version += 1;
        await this.deps.repo.saveAttempt(existing);
      }
      return existing;
    }
    const attempt: Attempt = {
      id: this.deps.newId('attempt'),
      product: PRODUCT,
      tenantId: assignment.tenantId,
      assignmentId,
      applicationId: assignment.applicationId,
      formVersionId: assignment.formVersionId,
      formHash: assignment.formHash,
      seed: assignment.seed,
      status: 'in_progress',
      responses: [],
      submittedHash: null,
      submittedAt: null,
      version: 1,
    };
    await this.deps.repo.createAttempt(attempt);
    assignment.status = 'in_progress';
    assignment.version += 1;
    await this.deps.repo.saveAssignment(assignment);
    return attempt;
  }

  /** Build the candidate's view of the attempt — deterministically ordered, keys stripped. */
  async candidateView(subject: string, attemptId: string): Promise<CandidateAttemptView> {
    const attempt = await this.requireOwnedAttempt(subject, attemptId);
    const form = await this.deps.repo.getForm(attempt.formVersionId);
    if (!form) throw notFound('Form not found');
    const order = this.orderedItemIds(form.itemIds, attempt.seed);
    const items: CandidateItemView[] = [];
    for (const id of order) {
      const item = await this.deps.repo.getItem(id);
      if (!item) continue;
      items.push({ itemId: item.id, type: item.type, prompt: item.prompt, options: item.options.map((o) => ({ id: o.id, label: o.label })) });
    }
    const latest = new Map<string, { itemId: string; value: string; revision: number }>();
    for (const r of attempt.responses) latest.set(r.itemId, { itemId: r.itemId, value: r.value, revision: r.revision });
    return { attemptId: attempt.id, assignmentId: attempt.assignmentId, status: attempt.status, items, responses: [...latest.values()], submittedAt: attempt.submittedAt };
  }

  async saveResponse(subject: string, attemptId: string, itemId: string, value: string): Promise<CandidateAttemptView> {
    const attempt = await this.requireOwnedAttempt(subject, attemptId);
    if (attempt.status === 'submitted') throw validation('A submitted attempt cannot be changed');
    const form = await this.deps.repo.getForm(attempt.formVersionId);
    if (!form || !form.itemIds.includes(itemId)) throw validation('That item is not part of this attempt');
    const priorForItem = attempt.responses.filter((r) => r.itemId === itemId).length;
    attempt.responses.push({ itemId, value, revision: priorForItem + 1, at: this.deps.clock().toISOString() });
    attempt.version += 1;
    await this.deps.repo.saveAttempt(attempt);
    return this.candidateView(subject, attemptId);
  }

  async pause(subject: string, attemptId: string): Promise<Attempt> {
    const attempt = await this.requireOwnedAttempt(subject, attemptId);
    if (attempt.status === 'in_progress') {
      attempt.status = 'paused';
      attempt.version += 1;
      await this.deps.repo.saveAttempt(attempt);
    }
    return attempt;
  }

  async submit(subject: string, attemptId: string): Promise<Attempt> {
    const attempt = await this.requireOwnedAttempt(subject, attemptId);
    if (attempt.status === 'submitted') return attempt; // idempotent: one immutable completed response (R-T32)
    attempt.status = 'submitted';
    attempt.submittedAt = this.deps.clock().toISOString();
    attempt.submittedHash = sha256({ responses: attempt.responses.map((r) => ({ itemId: r.itemId, value: r.value, revision: r.revision })) });
    attempt.version += 1;
    await this.deps.repo.saveAttempt(attempt);
    const assignment = await this.deps.repo.getAssignment(attempt.assignmentId);
    if (assignment) {
      assignment.status = 'submitted';
      assignment.version += 1;
      await this.deps.repo.saveAssignment(assignment);
    }
    await appendAudit(this.deps, { tenantId: attempt.tenantId, actorId: attempt.applicationId, action: 'test.submitted', subjectRef: attempt.id });
    await appendOutbox(this.deps, { tenantId: attempt.tenantId, type: 'TestSubmitted.v1', aggregateId: attempt.id, aggregateVersion: attempt.version, correlationId: attempt.applicationId, data: {} });
    return attempt;
  }
}
