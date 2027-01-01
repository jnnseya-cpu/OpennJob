import { Inject, Injectable } from '@nestjs/common';
import { ContractError, flagProhibitedCriteria, validateBlueprint, type ProhibitedFlag } from '@jnn/core';
import type { Actor } from './auth';
import { JNN_DEPS } from './auth';
import { requireCapability, requireSameTenant } from './access';
import type { JnnDeps } from './deps';
import { sha256 } from './envelope';
import { locked, validation } from './errors';
import { appendAudit, appendOutbox } from './ledger';
import type { RubricCriterion, RubricSection, RubricVersion } from './crm-types';
import { PRODUCT } from './types';

/**
 * Locked assessment rubrics for a requisition (R02, §14.5, R-T03).
 *
 * A rubric is drafted (A1), screened for prohibited criteria, then approved by an authorised
 * reviewer. Approval is refused while any prohibited criterion (age, nationality, gaps, postcode,
 * disability, prestige proxy, …) remains — it must be removed and routed to compliance review.
 * On approval the rubric is frozen with an immutable signed hash; editing it afterwards is
 * refused and a change means a new version.
 */
@Injectable()
export class RubricService {
  constructor(@Inject(JNN_DEPS) private readonly deps: JnnDeps) {}

  private toBlueprint(rubric: Pick<RubricVersion, 'id' | 'version' | 'sections' | 'criteria'>): unknown {
    return {
      rubric_version: rubric.id,
      blueprint_version: String(rubric.version),
      sections: rubric.sections.map((s) => ({ section: s.section, weight: s.weight })),
      criteria: rubric.criteria.map((c) => ({ criterion_id: c.criterion_id, section: c.section, weight: c.weight })),
    };
  }

  /** Validate structure via the shared blueprint contract, surfacing failures as 422. */
  private validateStructure(sections: RubricSection[], criteria: RubricCriterion[], id: string, version: number): void {
    try {
      validateBlueprint(this.toBlueprint({ id, version, sections, criteria }));
    } catch (err) {
      if (err instanceof ContractError) throw validation(`Invalid rubric: ${err.message}`, [{ field: err.path || 'rubric', message: err.message }]);
      throw err;
    }
  }

  async createRubric(
    actor: Actor,
    requisitionId: string,
    input: { purpose: string; sections: RubricSection[]; criteria: RubricCriterion[] },
  ): Promise<RubricVersion> {
    requireCapability(actor, 'requisition:write');
    const requisition = requireSameTenant(actor, await this.deps.repo.getRequisition(requisitionId));
    const existing = await this.deps.repo.listRubricsByRequisition(requisition.id);
    const version = existing.length + 1;
    this.validateStructure(input.sections, input.criteria, `rubric-draft-${version}`, version);
    const fairnessFlags = flagProhibitedCriteria(input.criteria.map((c) => ({ criterion_id: c.criterion_id, text: c.text })));

    const now = this.deps.clock().toISOString();
    const rubric: RubricVersion = {
      id: this.deps.newId('rubric'),
      product: PRODUCT,
      tenantId: actor.tenantId,
      requisitionId: requisition.id,
      version,
      purpose: input.purpose,
      sections: input.sections,
      criteria: input.criteria,
      status: 'draft',
      fairnessFlags,
      lockedHash: null,
      approvedBy: null,
      createdAt: now,
      updatedAt: now,
    };
    await this.deps.repo.createRubric(rubric);
    await appendAudit(this.deps, {
      tenantId: actor.tenantId,
      actorId: actor.membershipId,
      action: 'rubric.drafted',
      subjectRef: rubric.id,
      detail: { version, prohibitedFlags: fairnessFlags.length },
    });
    return rubric;
  }

  /**
   * Approve and freeze a rubric (R-T03). Refused while any prohibited criterion remains. On
   * success the rubric is immutable and its lockedHash signs the frozen content.
   */
  async approveRubric(actor: Actor, rubricId: string, expectedVersion?: number): Promise<RubricVersion> {
    requireCapability(actor, 'rubric:approve');
    const rubric = requireSameTenant(actor, await this.deps.repo.getRubric(rubricId));
    if (rubric.status === 'approved') throw locked('Rubric is already approved and frozen');
    if (expectedVersion !== undefined && expectedVersion !== rubric.version) throw validation('expected_version does not match this rubric version');

    const flags: ProhibitedFlag[] = flagProhibitedCriteria(rubric.criteria.map((c) => ({ criterion_id: c.criterion_id, text: c.text })));
    rubric.fairnessFlags = flags;
    if (flags.length > 0) {
      await this.deps.repo.saveRubric(rubric);
      await appendAudit(this.deps, {
        tenantId: actor.tenantId,
        actorId: actor.membershipId,
        action: 'rubric.approval_blocked_fairness',
        subjectRef: rubric.id,
        detail: { flags: flags.length },
      });
      throw validation(
        'Rubric contains prohibited criteria and cannot be approved; remove them and route to compliance review',
        flags.map((f) => ({ field: f.criterion_id, message: `${f.category}: ${f.term}` })),
      );
    }
    this.validateStructure(rubric.sections, rubric.criteria, rubric.id, rubric.version);

    rubric.status = 'approved';
    rubric.approvedBy = actor.membershipId;
    rubric.updatedAt = this.deps.clock().toISOString();
    rubric.lockedHash = sha256({ purpose: rubric.purpose, sections: rubric.sections, criteria: rubric.criteria, version: rubric.version });
    await this.deps.repo.saveRubric(rubric);
    await appendAudit(this.deps, { tenantId: actor.tenantId, actorId: actor.membershipId, action: 'rubric.approved', subjectRef: rubric.id, detail: { lockedHash: rubric.lockedHash } });
    await appendOutbox(this.deps, {
      tenantId: actor.tenantId,
      type: 'RubricApproved.v1',
      aggregateId: rubric.id,
      aggregateVersion: rubric.version,
      correlationId: rubric.requisitionId,
      data: { requisitionId: rubric.requisitionId, lockedHash: rubric.lockedHash },
    });
    return rubric;
  }

  async getRubric(actor: Actor, rubricId: string): Promise<RubricVersion> {
    requireCapability(actor, 'requisition:write');
    return requireSameTenant(actor, await this.deps.repo.getRubric(rubricId));
  }
}
