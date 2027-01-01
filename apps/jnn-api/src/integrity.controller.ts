import { Body, Controller, Get, Inject, Param, Post } from '@nestjs/common';
import type { z } from 'zod';
import { Actor, CurrentActor } from './auth';
import { IntegrityService } from './integrity.service';
import type { AuthenticityVerification, IntegrityCase, IntegrityPolicyVersion } from './integrity-types';
import {
  ZodPipe,
  approveIntegrityPolicySchema,
  authenticitySchema,
  integrityEventSchema,
  integrityReviewSchema,
  openIntegrityCaseSchema,
} from './schemas';

/** Assessment integrity: policy, cases, minimal events, human adjudication (§18). Reviewer-scoped. */
@Controller('api/v1')
export class IntegrityController {
  constructor(@Inject(IntegrityService) private readonly integrity: IntegrityService) {}

  @Post('assessment-blueprints/:id/integrity-policy')
  approvePolicy(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(approveIntegrityPolicySchema)) body: z.infer<typeof approveIntegrityPolicySchema>): Promise<IntegrityPolicyVersion> {
    return this.integrity.approvePolicy(actor, { ...body, blueprintRef: id });
  }

  @Post('applications/:id/integrity-cases')
  open(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(openIntegrityCaseSchema)) body: z.infer<typeof openIntegrityCaseSchema>): Promise<IntegrityCase> {
    return this.integrity.openCase(actor, id, body.attemptRef);
  }

  @Post('integrity-cases/:id/events')
  event(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(integrityEventSchema)) body: z.infer<typeof integrityEventSchema>): Promise<IntegrityCase> {
    return this.integrity.recordEvent(actor, id, body.eventType, body.evidenceRef);
  }

  @Post('integrity-cases/:id/review')
  review(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(integrityReviewSchema)) body: z.infer<typeof integrityReviewSchema>): Promise<IntegrityCase> {
    return this.integrity.reviewCase(actor, id, body.status, body.reason, body.claimantExplanation);
  }

  @Post('integrity-cases/:id/authenticity')
  authenticity(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(authenticitySchema)) body: z.infer<typeof authenticitySchema>): Promise<AuthenticityVerification> {
    return this.integrity.createAuthenticity(actor, id, body);
  }

  @Get('integrity-cases')
  list(@CurrentActor() actor: Actor): Promise<IntegrityCase[]> {
    return this.integrity.listCases(actor);
  }
}
