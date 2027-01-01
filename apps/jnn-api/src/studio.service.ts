import { Inject, Injectable } from '@nestjs/common';
import type { Actor } from './auth';
import { JNN_DEPS } from './auth';
import { requireCapability, requireSameTenant } from './access';
import type { JnnDeps } from './deps';
import { sha256 } from './envelope';
import { locked, notFound, validation } from './errors';
import { appendAudit } from './ledger';
import { OBJECTIVE_ITEM_TYPES, type ItemOption, type ItemType, type ItemVersion, type TestFormVersion } from './studio-types';
import { PRODUCT } from './types';

export interface CreateItemInput {
  criterionId: string;
  type: ItemType;
  prompt: string;
  options: ItemOption[];
  correctOptionIds?: string[];
  numericValue?: number;
  numericTolerance?: number;
  anchors: string[];
  equivalenceGroup?: string;
  accessibleVariantOf?: string;
}

export interface CreateFormInput {
  itemIds: string[];
  durationMinutes?: number;
  attemptLimit: number;
  allowResume: boolean;
  accommodationsNote?: string;
}

/**
 * Test Studio authoring (R04, R38, §14.4). Items carry a server-only answer key; forms freeze a
 * set of approved items and are hashed at approval. Nothing is assignable until a human with
 * authority approves it, and an approved form is immutable (R-T31). There is no live AI question
 * generation — every item is human-authored and human-approved.
 */
@Injectable()
export class StudioService {
  constructor(@Inject(JNN_DEPS) private readonly deps: JnnDeps) {}

  private async criterionOf(actor: Actor, requisitionId: string, criterionId: string): Promise<void> {
    const requisition = requireSameTenant(actor, await this.deps.repo.getRequisition(requisitionId));
    if (!requisition.rubricVersionId) throw validation('Requisition has no approved rubric');
    const rubric = await this.deps.repo.getRubric(requisition.rubricVersionId);
    if (!rubric || !rubric.criteria.some((c) => c.criterion_id === criterionId)) {
      throw validation('Item criterion is not in the approved rubric', [{ field: 'criterionId', message: 'unknown criterion' }]);
    }
  }

  async createItem(actor: Actor, requisitionId: string, input: CreateItemInput): Promise<ItemVersion> {
    requireCapability(actor, 'test:author');
    await this.criterionOf(actor, requisitionId, input.criterionId);

    const optionIds = new Set(input.options.map((o) => o.id));
    const isObjective = OBJECTIVE_ITEM_TYPES.includes(input.type);
    if (input.type === 'OBJECTIVE_SINGLE' || input.type === 'OBJECTIVE_MULTI') {
      const correct = input.correctOptionIds ?? [];
      if (correct.length === 0) throw validation('An objective item needs at least one correct option');
      if (input.type === 'OBJECTIVE_SINGLE' && correct.length !== 1) throw validation('A single-answer item needs exactly one correct option');
      for (const id of correct) if (!optionIds.has(id)) throw validation('A correct option id is not among the options');
    } else if (input.type === 'NUMERIC') {
      if (typeof input.numericValue !== 'number') throw validation('A numeric item needs an approved value');
    } else if (input.anchors.length === 0) {
      throw validation('An open-response item needs marking anchors');
    }

    const item: ItemVersion = {
      id: this.deps.newId('item'),
      product: PRODUCT,
      tenantId: actor.tenantId,
      requisitionId,
      criterionId: input.criterionId,
      type: input.type,
      prompt: input.prompt,
      options: input.options,
      answerKey: isObjective
        ? {
            correctOptionIds: input.correctOptionIds,
            numericValue: input.numericValue,
            numericTolerance: input.numericTolerance,
          }
        : null,
      anchors: input.anchors,
      equivalenceGroup: input.equivalenceGroup ?? null,
      accessibleVariantOf: input.accessibleVariantOf ?? null,
      author: actor.membershipId,
      status: 'draft',
      effectiveFrom: null,
      version: 1,
    };
    await this.deps.repo.createItem(item);
    return item;
  }

  async approveItem(actor: Actor, itemId: string): Promise<ItemVersion> {
    requireCapability(actor, 'test:approve');
    const item = requireSameTenant(actor, await this.deps.repo.getItem(itemId));
    if (item.status === 'retired') throw validation('A retired item cannot be approved');
    item.status = 'approved';
    item.effectiveFrom = this.deps.clock().toISOString();
    item.version += 1;
    await this.deps.repo.saveItem(item);
    await appendAudit(this.deps, { tenantId: actor.tenantId, actorId: actor.membershipId, action: 'item.approved', subjectRef: item.id });
    return item;
  }

  async retireItem(actor: Actor, itemId: string): Promise<ItemVersion> {
    requireCapability(actor, 'test:approve');
    const item = requireSameTenant(actor, await this.deps.repo.getItem(itemId));
    item.status = 'retired';
    item.version += 1;
    await this.deps.repo.saveItem(item);
    await appendAudit(this.deps, { tenantId: actor.tenantId, actorId: actor.membershipId, action: 'item.retired', subjectRef: item.id });
    return item;
  }

  async createForm(actor: Actor, requisitionId: string, input: CreateFormInput): Promise<TestFormVersion> {
    requireCapability(actor, 'test:author');
    const requisition = requireSameTenant(actor, await this.deps.repo.getRequisition(requisitionId));
    if (!requisition.rubricVersionId) throw validation('Requisition has no approved rubric');
    if (input.itemIds.length === 0) throw validation('A form needs at least one item');
    if (new Set(input.itemIds).size !== input.itemIds.length) throw validation('A form cannot list the same item twice');
    for (const id of input.itemIds) {
      const item = await this.deps.repo.getItem(id);
      if (!item || item.tenantId !== actor.tenantId || item.requisitionId !== requisitionId) throw validation(`Item ${id} is not a valid item for this requisition`);
      if (item.status !== 'approved') throw validation(`Item ${id} is not approved; a form may only include approved items`);
    }
    const form: TestFormVersion = {
      id: this.deps.newId('form'),
      product: PRODUCT,
      tenantId: actor.tenantId,
      requisitionId,
      rubricVersionId: requisition.rubricVersionId,
      itemIds: input.itemIds,
      status: 'draft',
      lockedHash: null,
      durationMinutes: input.durationMinutes ?? null,
      attemptLimit: input.attemptLimit,
      allowResume: input.allowResume,
      accommodationsNote: input.accommodationsNote ?? null,
      approvedBy: null,
      version: 1,
    };
    await this.deps.repo.createForm(form);
    return form;
  }

  async approveForm(actor: Actor, formId: string): Promise<TestFormVersion> {
    requireCapability(actor, 'test:approve');
    const form = requireSameTenant(actor, await this.deps.repo.getForm(formId));
    if (form.status === 'approved' && form.lockedHash) throw locked('This form version is already approved and frozen');
    if (form.status === 'retired') throw validation('A retired form cannot be approved');
    form.status = 'approved';
    form.approvedBy = actor.membershipId;
    form.lockedHash = sha256({
      itemIds: form.itemIds,
      durationMinutes: form.durationMinutes,
      attemptLimit: form.attemptLimit,
      allowResume: form.allowResume,
      rubricVersionId: form.rubricVersionId,
    });
    form.version += 1;
    await this.deps.repo.saveForm(form);
    await appendAudit(this.deps, { tenantId: actor.tenantId, actorId: actor.membershipId, action: 'form.approved', subjectRef: form.id, detail: { lockedHash: form.lockedHash } });
    return form;
  }

  async getForm(actor: Actor, formId: string): Promise<TestFormVersion> {
    requireCapability(actor, 'test:author');
    return requireSameTenant(actor, await this.deps.repo.getForm(formId));
  }

  async getItem(actor: Actor, itemId: string): Promise<ItemVersion> {
    requireCapability(actor, 'test:author');
    return requireSameTenant(actor, await this.deps.repo.getItem(itemId));
  }
}
