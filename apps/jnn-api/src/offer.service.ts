import { Inject, Injectable } from '@nestjs/common';
import type { Actor } from './auth';
import { JNN_DEPS } from './auth';
import { requireCapability, requireSameTenant } from './access';
import type { JnnDeps } from './deps';
import { conflict, forbidden, notFound, validation } from './errors';
import { appendAudit, appendOutbox } from './ledger';
import { transition } from './lifecycle-util';
import type { EmploymentRoute, Offer } from './placement-types';
import { PRODUCT } from './types';

/**
 * Conditional offers (R06, R44, R-T42). An offer carries only approved terms — a route, a valid
 * approved quote, a start date and a Key Information Document reference. There is one offer per
 * application. The candidate accepts or declines their own offer; an offer never charges them.
 */
@Injectable()
export class OfferService {
  constructor(@Inject(JNN_DEPS) private readonly deps: JnnDeps) {}

  async extend(
    actor: Actor,
    applicationId: string,
    input: { route: EmploymentRoute; quoteId: string; startDate: string; kidRef: string; rateNote: string },
  ): Promise<Offer> {
    requireCapability(actor, 'offer:approve');
    const application = requireSameTenant(actor, await this.deps.repo.getApplication(applicationId));
    if (await this.deps.repo.findOfferByApplication(applicationId)) throw conflict('An offer already exists for this application');

    // Only approved, unexpired terms (R-T42): the quote must belong to this requisition and be live.
    const quote = await this.deps.repo.getQuote(input.quoteId);
    if (!quote || quote.requisitionId !== application.requisitionId) throw validation('Quote not found for this requisition');
    if (quote.status !== 'approved') throw validation('Offer terms must use an approved quote');
    if (quote.validUntil && quote.validUntil < this.deps.clock().toISOString()) throw validation('The quote has expired; re-approve terms before offering');

    const reviews = await this.deps.repo.listReviewsByApplication(applicationId);
    const latestReview = reviews.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];

    const now = this.deps.clock().toISOString();
    const offer: Offer = {
      id: this.deps.newId('offer'),
      product: PRODUCT,
      tenantId: application.tenantId,
      applicationId,
      requisitionId: application.requisitionId,
      route: input.route,
      quoteId: input.quoteId,
      startDate: input.startDate,
      kidRef: input.kidRef,
      rateNote: input.rateNote,
      status: 'offered',
      decisionReviewId: latestReview?.id ?? '',
      createdAt: now,
      decidedAt: null,
      version: 1,
    };
    await this.deps.repo.createOffer(offer);
    application.stage = transition(application.stage, 'CONDITIONAL_OFFER');
    application.updatedAt = now;
    application.version += 1;
    await this.deps.repo.saveApplication(application);
    await appendAudit(this.deps, { tenantId: application.tenantId, actorId: actor.membershipId, action: 'offer.extended', subjectRef: offer.id, detail: { route: input.route } });
    await appendOutbox(this.deps, { tenantId: application.tenantId, type: 'ConditionalOfferMade.v1', aggregateId: offer.id, aggregateVersion: 1, correlationId: applicationId, data: {} });
    return offer;
  }

  /** The candidate accepts or declines their own offer. */
  async respond(subject: string, applicationId: string, accept: boolean): Promise<Offer> {
    const application = await this.deps.repo.getApplication(applicationId);
    if (!application) throw notFound('Application not found');
    if (application.subject !== subject) throw forbidden('Not found');
    const offer = await this.deps.repo.findOfferByApplication(applicationId);
    if (!offer || offer.status !== 'offered') throw validation('No open offer to respond to');

    const now = this.deps.clock().toISOString();
    offer.status = accept ? 'accepted' : 'declined';
    offer.decidedAt = now;
    offer.version += 1;
    await this.deps.repo.saveOffer(offer);
    application.stage = transition(application.stage, accept ? 'ACCEPTED' : 'DECLINED');
    application.updatedAt = now;
    application.version += 1;
    await this.deps.repo.saveApplication(application);
    await appendAudit(this.deps, { tenantId: application.tenantId, actorId: application.membershipId, action: accept ? 'offer.accepted' : 'offer.declined', subjectRef: offer.id });
    if (accept) await appendOutbox(this.deps, { tenantId: application.tenantId, type: 'OfferAccepted.v1', aggregateId: offer.id, aggregateVersion: offer.version, correlationId: applicationId, data: {} });
    return offer;
  }

  /** An operator records an offer lapsing (neutral; never a silent expiry into rejection). */
  async expire(actor: Actor, applicationId: string): Promise<Offer> {
    requireCapability(actor, 'offer:approve');
    const application = requireSameTenant(actor, await this.deps.repo.getApplication(applicationId));
    const offer = await this.deps.repo.findOfferByApplication(applicationId);
    if (!offer || offer.status !== 'offered') throw validation('No open offer to expire');
    offer.status = 'expired';
    offer.decidedAt = this.deps.clock().toISOString();
    offer.version += 1;
    await this.deps.repo.saveOffer(offer);
    application.stage = transition(application.stage, 'EXPIRED');
    application.version += 1;
    await this.deps.repo.saveApplication(application);
    await appendAudit(this.deps, { tenantId: application.tenantId, actorId: actor.membershipId, action: 'offer.expired', subjectRef: offer.id });
    return offer;
  }

  async getForStaff(actor: Actor, applicationId: string): Promise<Offer | undefined> {
    requireCapability(actor, 'application:read_evidence');
    requireSameTenant(actor, await this.deps.repo.getApplication(applicationId));
    return this.deps.repo.findOfferByApplication(applicationId);
  }
}
