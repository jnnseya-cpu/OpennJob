import { Body, Controller, Get, Inject, Param, Post } from '@nestjs/common';
import type { z } from 'zod';
import { Actor, CurrentActor } from './auth';
import { OfferService } from './offer.service';
import { PlacementService } from './placement.service';
import { ReportingService, type PilotReport } from './reporting.service';
import type { Offer, PlacementIntent } from './placement-types';
import type { Application } from './job-types';
import {
  ZodPipe,
  assignmentTransitionSchema,
  confirmStartSchema,
  extendOfferSchema,
  handoffSchema,
  readinessSchema,
} from './schemas';

/** Offers, placement handoff, assignment and reporting (R06/R07, §14.7). Staff-scoped. */
@Controller('api/v1')
export class PlacementController {
  constructor(
    @Inject(OfferService) private readonly offers: OfferService,
    @Inject(PlacementService) private readonly placements: PlacementService,
    @Inject(ReportingService) private readonly reporting: ReportingService,
  ) {}

  @Post('applications/:id/offers')
  extend(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(extendOfferSchema)) body: z.infer<typeof extendOfferSchema>): Promise<Offer> {
    return this.offers.extend(actor, id, body);
  }

  @Get('applications/:id/offers')
  getOffer(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<Offer | undefined> {
    return this.offers.getForStaff(actor, id);
  }

  @Post('applications/:id/offers/expire')
  expire(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<Offer> {
    return this.offers.expire(actor, id);
  }

  @Post('applications/:id/placement-handoff')
  handoff(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(handoffSchema)) body: z.infer<typeof handoffSchema>): Promise<PlacementIntent> {
    return this.placements.requestHandoff(actor, id, body.channel);
  }

  @Post('applications/:id/placement-readiness')
  readiness(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(readinessSchema)) body: z.infer<typeof readinessSchema>): Promise<PlacementIntent> {
    return this.placements.recordReadiness(actor, id, body);
  }

  @Post('applications/:id/start')
  start(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(confirmStartSchema)) body: z.infer<typeof confirmStartSchema>): Promise<PlacementIntent> {
    return this.placements.confirmStart(actor, id, body.effectiveDate);
  }

  @Post('applications/:id/assignment')
  assignment(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(assignmentTransitionSchema)) body: z.infer<typeof assignmentTransitionSchema>): Promise<Application> {
    return this.placements.transitionAssignment(actor, id, body.to);
  }

  @Get('applications/:id/placement-intent')
  intent(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<PlacementIntent | undefined> {
    return this.placements.getIntentForStaff(actor, id);
  }

  @Get('reports/pilot')
  report(@CurrentActor() actor: Actor): Promise<PilotReport> {
    return this.reporting.pilotReport(actor);
  }
}
