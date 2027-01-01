import { Body, Controller, Get, Inject, Param, Post } from '@nestjs/common';
import type { z } from 'zod';
import { Actor, CurrentActor } from './auth';
import { CommsService } from './comms.service';
import { PrivacyService } from './privacy.service';
import type { CommsMessage } from './comms-types';
import type { Challenge, PrivacyRequest } from './privacy-types';
import { ZodPipe, commsReceiptSchema, privacyResolveSchema, reviewChallengeSchema, sendCommsSchema } from './schemas';

/** Shared comms outbox, privacy handling and challenge review (R34, annex §8). Staff-scoped. */
@Controller('api/v1')
export class CommsController {
  constructor(
    @Inject(CommsService) private readonly comms: CommsService,
    @Inject(PrivacyService) private readonly privacy: PrivacyService,
  ) {}

  @Post('comms/commands')
  enqueue(@CurrentActor() actor: Actor, @Body(new ZodPipe(sendCommsSchema)) body: z.infer<typeof sendCommsSchema>): Promise<CommsMessage> {
    return this.comms.enqueue(actor, body);
  }

  @Get('comms/messages')
  list(@CurrentActor() actor: Actor): Promise<CommsMessage[]> {
    return this.comms.listForStaff(actor);
  }

  @Post('comms/messages/:id/receipt')
  receipt(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(commsReceiptSchema)) body: z.infer<typeof commsReceiptSchema>): Promise<CommsMessage> {
    return this.comms.recordReceipt(actor, id, body.status);
  }

  @Get('privacy-requests')
  privacyQueue(@CurrentActor() actor: Actor): Promise<PrivacyRequest[]> {
    return this.privacy.listForHandling(actor);
  }

  @Post('privacy-requests/:id/resolve')
  resolve(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(privacyResolveSchema)) body: z.infer<typeof privacyResolveSchema>): Promise<PrivacyRequest> {
    return this.privacy.resolve(actor, id, body);
  }

  @Get('challenges')
  challenges(@CurrentActor() actor: Actor): Promise<Challenge[]> {
    return this.privacy.listChallengesForStaff(actor);
  }

  @Post('challenges/:id/review')
  reviewChallenge(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(reviewChallengeSchema)) body: z.infer<typeof reviewChallengeSchema>): Promise<Challenge> {
    return this.privacy.reviewChallenge(actor, id, body.note);
  }
}
