import { Body, Controller, Delete, Get, Inject, Param, Post } from '@nestjs/common';
import type { z } from 'zod';
import { Actor, CurrentActor, Roles } from './auth';
import { ApplicationService } from './application.service';
import { AssessmentDeliveryService, type CandidateAttemptView } from './assessment-delivery.service';
import { OfferService } from './offer.service';
import { PrivacyService } from './privacy.service';
import { LocalService } from './local.service';
import { PermanentService } from './permanent.service';
import { DiscoveryService } from './discovery.service';
import type { Application } from './job-types';
import type { Attempt } from './studio-types';
import type { Offer } from './placement-types';
import type { Challenge, PrivacyRequest } from './privacy-types';
import type { LocalClaim } from './local-types';
import type { PermanentOffer } from './permanent-types';
import type { AlertSubscription, SavedJob, SavedSearch } from './discovery-types';
import { ZodPipe, createAlertSchema, localClaimSchema, privacyRequestSchema, raiseChallengeSchema, respondPermanentOfferSchema, saveJobSchema, saveResponseSchema } from './schemas';

/**
 * A candidate's own applications and test attempts (R03/R04, §14.7). Everything is scoped to the
 * actor's subject — never another candidate (R-T33). Attempt views carry no answer key.
 */
@Controller('api/v1/my')
export class MyController {
  constructor(
    @Inject(ApplicationService) private readonly applications: ApplicationService,
    @Inject(AssessmentDeliveryService) private readonly delivery: AssessmentDeliveryService,
    @Inject(OfferService) private readonly offers: OfferService,
    @Inject(PrivacyService) private readonly privacy: PrivacyService,
    @Inject(LocalService) private readonly local: LocalService,
    @Inject(PermanentService) private readonly permanent: PermanentService,
    @Inject(DiscoveryService) private readonly discovery: DiscoveryService,
  ) {}

  @Get('applications')
  list(@CurrentActor() actor: Actor): Promise<Application[]> {
    return this.applications.listOwn(actor.subject);
  }

  @Get('applications/:id')
  get(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<Application> {
    return this.applications.getOwn(actor.subject, id);
  }

  @Roles('candidate')
  @Post('test-assignments/:id/start')
  start(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<Attempt> {
    return this.delivery.startOrResume(actor.subject, id);
  }

  @Roles('candidate')
  @Get('test-attempts/:id')
  view(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<CandidateAttemptView> {
    return this.delivery.candidateView(actor.subject, id);
  }

  @Roles('candidate')
  @Post('test-attempts/:id/responses')
  respond(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body(new ZodPipe(saveResponseSchema)) body: z.infer<typeof saveResponseSchema>,
  ): Promise<CandidateAttemptView> {
    return this.delivery.saveResponse(actor.subject, id, body.itemId, body.value);
  }

  @Roles('candidate')
  @Post('test-attempts/:id/pause')
  pause(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<Attempt> {
    return this.delivery.pause(actor.subject, id);
  }

  @Roles('candidate')
  @Post('test-attempts/:id/submit')
  submit(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<Attempt> {
    return this.delivery.submit(actor.subject, id);
  }

  @Roles('candidate')
  @Post('applications/:id/offer/accept')
  acceptOffer(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<Offer> {
    return this.offers.respond(actor.subject, id, true);
  }

  @Roles('candidate')
  @Post('applications/:id/offer/decline')
  declineOffer(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<Offer> {
    return this.offers.respond(actor.subject, id, false);
  }

  @Roles('candidate')
  @Post('permanent-offers/:id/respond')
  respondPermanentOffer(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(respondPermanentOfferSchema)) body: z.infer<typeof respondPermanentOfferSchema>): Promise<PermanentOffer> {
    return this.permanent.respondToOffer(actor, id, body.accept);
  }

  @Roles('candidate')
  @Post('saved-jobs')
  saveJob(@CurrentActor() actor: Actor, @Body(new ZodPipe(saveJobSchema)) body: z.infer<typeof saveJobSchema>): Promise<SavedJob> {
    return this.discovery.saveJob(actor, body.jobId);
  }

  @Roles('candidate')
  @Get('saved-jobs')
  listSavedJobs(@CurrentActor() actor: Actor): Promise<SavedJob[]> {
    return this.discovery.listSavedJobs(actor);
  }

  @Roles('candidate')
  @Delete('saved-jobs/:jobId')
  unsaveJob(@CurrentActor() actor: Actor, @Param('jobId') jobId: string): Promise<{ removed: true }> {
    return this.discovery.unsaveJob(actor, jobId).then(() => ({ removed: true as const }));
  }

  @Roles('candidate')
  @Post('saved-searches')
  saveSearch(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<SavedSearch> {
    return this.discovery.saveSearch(actor, body ?? {});
  }

  @Roles('candidate')
  @Get('saved-searches')
  listSavedSearches(@CurrentActor() actor: Actor): Promise<SavedSearch[]> {
    return this.discovery.listSavedSearches(actor);
  }

  @Roles('candidate')
  @Post('alerts')
  createAlert(@CurrentActor() actor: Actor, @Body(new ZodPipe(createAlertSchema)) body: z.infer<typeof createAlertSchema>): Promise<AlertSubscription> {
    return this.discovery.createAlert(actor, body.savedSearchId, body.channel, body.frequency);
  }

  @Roles('candidate')
  @Get('alerts')
  listAlerts(@CurrentActor() actor: Actor): Promise<AlertSubscription[]> {
    return this.discovery.listAlerts(actor);
  }

  @Roles('candidate')
  @Post('privacy-requests')
  raisePrivacy(@CurrentActor() actor: Actor, @Body(new ZodPipe(privacyRequestSchema)) body: z.infer<typeof privacyRequestSchema>): Promise<PrivacyRequest> {
    return this.privacy.raise(actor, body.type);
  }

  @Roles('candidate')
  @Get('privacy-requests')
  myPrivacy(@CurrentActor() actor: Actor): Promise<PrivacyRequest[]> {
    return this.privacy.listMine(actor);
  }

  @Roles('candidate')
  @Post('applications/:id/challenges')
  raiseChallenge(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(raiseChallengeSchema)) body: z.infer<typeof raiseChallengeSchema>): Promise<Challenge> {
    return this.privacy.raiseChallenge(actor, id, body);
  }

  @Roles('candidate')
  @Get('challenges')
  myChallenges(@CurrentActor() actor: Actor): Promise<Challenge[]> {
    return this.privacy.listMyChallenges(actor);
  }

  @Roles('candidate')
  @Post('applications/:id/local-claim')
  localClaim(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(localClaimSchema)) body: z.infer<typeof localClaimSchema>): Promise<LocalClaim> {
    return this.local.submitClaim(actor, id, body);
  }
}
