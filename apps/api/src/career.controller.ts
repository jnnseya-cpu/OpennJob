import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import { CurrentUser } from './auth.guard';
import { CareerService } from './career.service';
import { ZodPipe } from './schemas';
import {
  captureOpportunitySchema,
  createCampaignSchema,
  createClaimSchema,
  createContactSchema,
  createOfferSchema,
  createSignalSchema,
  createWatchSchema,
  draftMessageSchema,
  milestoneSchema,
  pursueSchema,
  recordOutcomeFeedbackSchema,
  saveRevisionSchema,
  taskStatusSchema,
  updateCampaignSchema,
  updateClaimSchema,
  updateContactSchema,
  updateOfferSchema,
} from './career.schemas';
import type {
  CaptureOpportunityInput,
  CreateCampaignInput,
  CreateClaimInput,
  CreateContactInput,
  CreateOfferInput,
  CreateSignalInput,
  CreateWatchInput,
  DraftMessageInput,
  MilestoneInput,
  PursueInput,
  RecordOutcomeFeedbackInput,
  SaveRevisionInput,
  TaskStatusInput,
  UpdateCampaignInput,
  UpdateClaimInput,
  UpdateContactInput,
  UpdateOfferInput,
} from './career.schemas';

/**
 * OpennJob campaign career routes (Phase 1). Every handler is protected by the global AccessTokenGuard
 * and reads the subject with @CurrentUser() — no route accepts a userId from a body, query or path.
 * When the feature flag is off, the service throws NotFoundException, so these routes behave as if
 * they do not exist. Each route is covered by apps/api/test/isolation.test.ts.
 */
@Controller('career')
export class CareerController {
  constructor(@Inject(CareerService) private readonly service: CareerService) {}

  @Get('campaign')
  getCampaign(@CurrentUser() userId: string) {
    return this.service.getState(userId);
  }

  @Post('campaign')
  @HttpCode(201)
  createCampaign(@CurrentUser() userId: string, @Body(new ZodPipe(createCampaignSchema)) body: CreateCampaignInput) {
    return this.service.createCampaign(userId, body);
  }

  @Put('campaign/:id')
  updateCampaign(@CurrentUser() userId: string, @Param('id') id: string, @Body(new ZodPipe(updateCampaignSchema)) body: UpdateCampaignInput) {
    return this.service.updateCampaign(userId, id, body);
  }

  @Post('campaign/:id/pause')
  @HttpCode(200)
  pauseCampaign(@CurrentUser() userId: string, @Param('id') id: string) {
    return this.service.pauseCampaign(userId, id);
  }

  @Get('evidence')
  evidence(@CurrentUser() userId: string) {
    return this.service.listEvidence(userId);
  }

  @Post('evidence/revision')
  @HttpCode(201)
  saveRevision(@CurrentUser() userId: string, @Body(new ZodPipe(saveRevisionSchema)) body: SaveRevisionInput) {
    return this.service.saveRevision(userId, body);
  }

  @Post('evidence/claims')
  @HttpCode(201)
  createClaim(@CurrentUser() userId: string, @Body(new ZodPipe(createClaimSchema)) body: CreateClaimInput) {
    return this.service.createClaim(userId, body);
  }

  @Put('evidence/claims/:id')
  updateClaim(@CurrentUser() userId: string, @Param('id') id: string, @Body(new ZodPipe(updateClaimSchema)) body: UpdateClaimInput) {
    return this.service.updateClaim(userId, id, body);
  }

  @Get('positioning')
  positioning(@CurrentUser() userId: string) {
    return this.service.positioning(userId);
  }

  @Get('opportunities')
  opportunities(@CurrentUser() userId: string) {
    return this.service.listOpportunities(userId);
  }

  @Post('opportunities/capture')
  @HttpCode(201)
  capture(@CurrentUser() userId: string, @Body(new ZodPipe(captureOpportunitySchema)) body: CaptureOpportunityInput) {
    return this.service.captureOpportunity(userId, body);
  }

  @Get('opportunities/:id')
  opportunity(@CurrentUser() userId: string, @Param('id') id: string) {
    return this.service.getOpportunity(userId, id);
  }

  @Get('opportunities/:id/duplicates')
  duplicates(@CurrentUser() userId: string, @Param('id') id: string) {
    return this.service.duplicatesOf(userId, id);
  }

  @Get('opportunities/:id/qualify')
  qualify(@CurrentUser() userId: string, @Param('id') id: string) {
    return this.service.qualify(userId, id);
  }

  @Get('opportunities/:id/studio')
  studio(@CurrentUser() userId: string, @Param('id') id: string) {
    return this.service.studio(userId, id);
  }

  @Post('opportunities/:id/pursue')
  @HttpCode(201)
  pursue(@CurrentUser() userId: string, @Param('id') id: string, @Body(new ZodPipe(pursueSchema)) body: PursueInput) {
    return this.service.pursue(userId, id, body);
  }

  @Get('application-links')
  links(@CurrentUser() userId: string) {
    return this.service.listApplicationLinks(userId);
  }

  @Post('application-links/:id/milestone')
  @HttpCode(201)
  milestone(@CurrentUser() userId: string, @Param('id') id: string, @Body(new ZodPipe(milestoneSchema)) body: MilestoneInput) {
    return this.service.recordMilestone(userId, id, body);
  }

  @Get('application-links/:id/timeline')
  timeline(@CurrentUser() userId: string, @Param('id') id: string) {
    return this.service.timeline(userId, id);
  }

  @Get('opportunities/:id/interview')
  interview(@CurrentUser() userId: string, @Param('id') id: string) {
    return this.service.interviewRoom(userId, id);
  }

  // JH-11 relationship CRM
  @Get('contacts')
  contacts(@CurrentUser() userId: string) {
    return this.service.listContacts(userId);
  }

  @Post('contacts')
  @HttpCode(201)
  createContact(@CurrentUser() userId: string, @Body(new ZodPipe(createContactSchema)) body: CreateContactInput) {
    return this.service.createContact(userId, body);
  }

  @Put('contacts/:id')
  updateContact(@CurrentUser() userId: string, @Param('id') id: string, @Body(new ZodPipe(updateContactSchema)) body: UpdateContactInput) {
    return this.service.updateContact(userId, id, body);
  }

  @Delete('contacts/:id')
  @HttpCode(204)
  deleteContact(@CurrentUser() userId: string, @Param('id') id: string) {
    return this.service.deleteContact(userId, id);
  }

  @Post('contacts/:id/draft')
  @HttpCode(200)
  draft(@CurrentUser() userId: string, @Param('id') id: string, @Body(new ZodPipe(draftMessageSchema)) body: DraftMessageInput) {
    return this.service.draftContactMessage(userId, id, body.opportunityId);
  }

  // JH-12 follow-up tasks + daily planner
  @Get('tasks')
  tasks(@CurrentUser() userId: string) {
    return this.service.listTasks(userId);
  }

  @Post('tasks/:id/status')
  @HttpCode(200)
  taskStatus(@CurrentUser() userId: string, @Param('id') id: string, @Body(new ZodPipe(taskStatusSchema)) body: TaskStatusInput) {
    return this.service.completeTask(userId, id, body.status);
  }

  @Get('plan')
  plan(@CurrentUser() userId: string) {
    return this.service.plan(userId);
  }

  // JH-09 downloadable application pack
  @Get('opportunities/:id/pack')
  applicationPack(@CurrentUser() userId: string, @Param('id') id: string) {
    return this.service.applicationPack(userId, id);
  }

  // JH-14 outcome diagnosis
  @Get('diagnostics')
  diagnostics(@CurrentUser() userId: string) {
    return this.service.diagnostics(userId);
  }

  // JH-14 outcome feedback (candidate-recorded; labelled provenance)
  @Get('outcome-feedback')
  outcomeFeedback(@CurrentUser() userId: string) {
    return this.service.listOutcomeFeedback(userId);
  }

  @Post('applications/:linkId/outcome-feedback')
  @HttpCode(201)
  recordOutcomeFeedback(@CurrentUser() userId: string, @Param('linkId') linkId: string, @Body(new ZodPipe(recordOutcomeFeedbackSchema)) body: RecordOutcomeFeedbackInput) {
    return this.service.recordOutcomeFeedback(userId, linkId, body);
  }

  // JH-15 offers
  @Get('offers')
  offers(@CurrentUser() userId: string) {
    return this.service.listOffers(userId);
  }

  @Post('offers')
  @HttpCode(201)
  createOffer(@CurrentUser() userId: string, @Body(new ZodPipe(createOfferSchema)) body: CreateOfferInput) {
    return this.service.createOffer(userId, body);
  }

  @Put('offers/:id')
  updateOffer(@CurrentUser() userId: string, @Param('id') id: string, @Body(new ZodPipe(updateOfferSchema)) body: UpdateOfferInput) {
    return this.service.updateOffer(userId, id, body);
  }

  @Delete('offers/:id')
  @HttpCode(204)
  deleteOffer(@CurrentUser() userId: string, @Param('id') id: string) {
    return this.service.deleteOffer(userId, id);
  }

  // JH-08 employer watchlist (candidate-entered)
  @Get('watchlist')
  watchlist(@CurrentUser() userId: string) {
    return this.service.listWatches(userId);
  }

  @Post('watchlist')
  @HttpCode(201)
  createWatch(@CurrentUser() userId: string, @Body(new ZodPipe(createWatchSchema)) body: CreateWatchInput) {
    return this.service.createWatch(userId, body);
  }

  @Delete('watchlist/:id')
  @HttpCode(204)
  deleteWatch(@CurrentUser() userId: string, @Param('id') id: string) {
    return this.service.deleteWatch(userId, id);
  }

  @Post('watchlist/:id/signal')
  @HttpCode(201)
  addSignal(@CurrentUser() userId: string, @Param('id') id: string, @Body(new ZodPipe(createSignalSchema)) body: CreateSignalInput) {
    return this.service.addSignal(userId, id, body);
  }
}
