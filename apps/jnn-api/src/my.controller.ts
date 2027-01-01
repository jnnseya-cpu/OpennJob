import { Body, Controller, Get, Inject, Param, Post } from '@nestjs/common';
import type { z } from 'zod';
import { Actor, CurrentActor, Roles } from './auth';
import { ApplicationService } from './application.service';
import { AssessmentDeliveryService, type CandidateAttemptView } from './assessment-delivery.service';
import { OfferService } from './offer.service';
import type { Application } from './job-types';
import type { Attempt } from './studio-types';
import type { Offer } from './placement-types';
import { ZodPipe, saveResponseSchema } from './schemas';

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
}
