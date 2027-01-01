import { Body, Controller, Get, Inject, Param, Post } from '@nestjs/common';
import type { z } from 'zod';
import type { ApplicationStage } from '@jnn/core';
import { Actor, CurrentActor } from './auth';
import { AssessmentService } from './assessment.service';
import { ReviewService, type ReviewQueueEntry } from './review.service';
import { InterviewService } from './interview.service';
import type { CompositeAssessment, HumanReviewRecord, Interview, InterviewPacket } from './review-types';
import type { Application } from './job-types';
import { ZodPipe, advanceStageSchema, decideSchema, scheduleInterviewSchema } from './schemas';

/** Composite assessment, human review queue/decisions, and interviews (R05, §14.7). Staff-scoped. */
@Controller('api/v1')
export class ReviewController {
  constructor(
    @Inject(AssessmentService) private readonly assessments: AssessmentService,
    @Inject(ReviewService) private readonly reviews: ReviewService,
    @Inject(InterviewService) private readonly interviews: InterviewService,
  ) {}

  @Post('applications/:id/stage')
  advance(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(advanceStageSchema)) body: { to: string }): Promise<Application> {
    return this.assessments.advanceStage(actor, id, body.to as ApplicationStage);
  }

  @Post('applications/:id/composite-assessments')
  build(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<CompositeAssessment> {
    return this.assessments.buildComposite(actor, id);
  }

  @Get('applications/:id/composite-assessments')
  getAssessment(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<CompositeAssessment | undefined> {
    return this.assessments.getAssessmentForStaff(actor, id);
  }

  @Post('applications/:id/interview-recommendations')
  packet(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<InterviewPacket> {
    return this.assessments.preparePacket(actor, id);
  }

  @Get('review-queue')
  queue(@CurrentActor() actor: Actor): Promise<ReviewQueueEntry[]> {
    return this.reviews.queue(actor);
  }

  @Post('applications/:id/decisions')
  decide(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(decideSchema)) body: z.infer<typeof decideSchema>): Promise<HumanReviewRecord> {
    return this.reviews.decide(actor, id, body);
  }

  @Get('applications/:id/decisions')
  decisions(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<HumanReviewRecord[]> {
    return this.reviews.listDecisions(actor, id);
  }

  @Post('applications/:id/interviews')
  schedule(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(scheduleInterviewSchema)) body: z.infer<typeof scheduleInterviewSchema>): Promise<Interview> {
    return this.interviews.schedule(actor, id, body);
  }

  @Get('applications/:id/interviews')
  listInterviews(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<Interview[]> {
    return this.interviews.listForStaff(actor, id);
  }
}
