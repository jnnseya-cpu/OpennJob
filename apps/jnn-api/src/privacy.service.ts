import { Inject, Injectable } from '@nestjs/common';
import { flagProhibitedCriteria } from '@jnn/core';
import type { Actor } from './auth';
import { JNN_DEPS } from './auth';
import { requireCapability, requireSameTenant } from './access';
import type { JnnDeps } from './deps';
import { notFound, validation } from './errors';
import { appendAudit } from './ledger';
import type { Challenge, PrivacyRequest, PrivacyRequestType } from './privacy-types';

/**
 * Data-subject requests and assessment challenges (annex §8 DP duties; candidate rights in
 * §16.4/§18). A candidate raises a request or a challenge about THEIR OWN record only. The
 * data-protection lead resolves privacy requests: an erasure revokes product access and is scoped,
 * but NEVER auto-deletes records held under a legal hold or a statutory retention duty, and never
 * blocks wages or statutory obligations (those live with the actual employer, outside JNN-R).
 */
@Injectable()
export class PrivacyService {
  constructor(@Inject(JNN_DEPS) private readonly deps: JnnDeps) {}

  async raise(actor: Actor, type: PrivacyRequestType): Promise<PrivacyRequest> {
    requireCapability(actor, 'candidate:self');
    const now = this.deps.clock().toISOString();
    const request: PrivacyRequest = {
      id: this.deps.newId('privacy'),
      product: 'JNN_R',
      tenantId: actor.tenantId,
      subject: actor.subject,
      type,
      status: 'open',
      scope: null,
      legalHold: false,
      createdAt: now,
      resolvedAt: null,
      resolutionNote: null,
      version: 1,
    };
    await this.deps.repo.createPrivacyRequest(request);
    await appendAudit(this.deps, { tenantId: actor.tenantId, actorId: actor.membershipId, action: 'privacy.raised', subjectRef: request.id, detail: { type } });
    return request;
  }

  /** The candidate sees only their own requests. */
  async listMine(actor: Actor): Promise<PrivacyRequest[]> {
    requireCapability(actor, 'candidate:self');
    return (await this.deps.repo.listPrivacyBySubject(actor.subject)).filter((r) => r.tenantId === actor.tenantId);
  }

  async listForHandling(actor: Actor): Promise<PrivacyRequest[]> {
    requireCapability(actor, 'privacy:handle');
    return this.deps.repo.listPrivacyByTenant(actor.tenantId);
  }

  /**
   * The data-protection lead resolves a request. A legal hold refuses erasure (records are kept
   * for the statutory duty); otherwise the request is actioned. An actioned ERASURE suspends the
   * subject's product access in this tenant but deletes no statutory record automatically.
   */
  async resolve(actor: Actor, id: string, input: { legalHold: boolean; scope: string; note: string }): Promise<PrivacyRequest> {
    requireCapability(actor, 'privacy:handle');
    const request = requireSameTenant(actor, await this.deps.repo.getPrivacyRequest(id));
    if (request.status !== 'open') throw validation('this request is already resolved');
    const now = this.deps.clock().toISOString();
    request.scope = input.scope;
    request.legalHold = input.legalHold;
    request.resolvedAt = now;
    request.resolutionNote = input.note;
    request.version += 1;
    if (input.legalHold) {
      request.status = 'refused_legal_hold';
    } else {
      request.status = 'actioned';
      if (request.type === 'ERASURE') {
        // Revoke product access in this tenant only; never touch statutory records or other tenants.
        const membership = await this.deps.repo.findMembership(request.subject, request.tenantId);
        if (membership && membership.status !== 'revoked') {
          membership.status = 'suspended';
          membership.updatedAt = now;
          membership.version += 1;
          await this.deps.repo.saveMembership(membership);
        }
      }
    }
    await this.deps.repo.savePrivacyRequest(request);
    await appendAudit(this.deps, { tenantId: actor.tenantId, actorId: actor.membershipId, action: 'privacy.resolved', subjectRef: request.id, detail: { status: request.status, type: request.type } });
    return request;
  }

  // ---- Assessment challenges (candidate right to challenge a criterion) ----

  async raiseChallenge(actor: Actor, applicationId: string, input: { criterionRef: string; detail: string }): Promise<Challenge> {
    requireCapability(actor, 'candidate:self');
    const application = await this.deps.repo.getApplication(applicationId);
    if (!application || application.subject !== actor.subject) throw notFound('application not found');
    // Reject a challenge whose free text tries to smuggle in a prohibited/protected attribute.
    const flags = flagProhibitedCriteria([{ criterion_id: 'challenge', text: input.detail }]);
    if (flags.length > 0) throw validation('the challenge text contains a prohibited or protected attribute');
    const now = this.deps.clock().toISOString();
    const challenge: Challenge = {
      id: this.deps.newId('challenge'),
      product: 'JNN_R',
      tenantId: application.tenantId,
      applicationId,
      subject: actor.subject,
      criterionRef: input.criterionRef,
      detail: input.detail,
      status: 'open',
      createdAt: now,
      reviewedAt: null,
      reviewNote: null,
      version: 1,
    };
    await this.deps.repo.createChallenge(challenge);
    await appendAudit(this.deps, { tenantId: application.tenantId, actorId: actor.membershipId, action: 'challenge.raised', subjectRef: challenge.id });
    return challenge;
  }

  async listMyChallenges(actor: Actor): Promise<Challenge[]> {
    requireCapability(actor, 'candidate:self');
    return this.deps.repo.listChallengesBySubject(actor.subject);
  }

  async listChallengesForStaff(actor: Actor): Promise<Challenge[]> {
    requireCapability(actor, 'application:read_evidence');
    return this.deps.repo.listChallengesByTenant(actor.tenantId);
  }

  async reviewChallenge(actor: Actor, id: string, note: string): Promise<Challenge> {
    requireCapability(actor, 'review:decide');
    const challenge = requireSameTenant(actor, await this.deps.repo.getChallenge(id));
    challenge.status = 'reviewed';
    challenge.reviewedAt = this.deps.clock().toISOString();
    challenge.reviewNote = note;
    challenge.version += 1;
    await this.deps.repo.saveChallenge(challenge);
    await appendAudit(this.deps, { tenantId: actor.tenantId, actorId: actor.membershipId, action: 'challenge.reviewed', subjectRef: challenge.id });
    return challenge;
  }
}
