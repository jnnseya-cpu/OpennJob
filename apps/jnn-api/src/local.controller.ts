import { Body, Controller, Get, Inject, Param, Post } from '@nestjs/common';
import type { z } from 'zod';
import { Actor, CurrentActor } from './auth';
import { LocalService } from './local.service';
import type { JobBaseVersion, LocalCase, LocalPolicyVersion, LocalStatusView } from './local-types';
import {
  ZodPipe,
  approveLocalPolicySchema,
  computeLocalCaseSchema,
  createBaseVersionSchema,
  localDecisionSchema,
} from './schemas';

/** Local 30-mile policy, bases, distance cases and clearance (§17). Staff/verifier-scoped. */
@Controller('api/v1')
export class LocalController {
  constructor(@Inject(LocalService) private readonly local: LocalService) {}

  @Post('requisitions/:id/base-versions')
  createBase(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(createBaseVersionSchema)) body: z.infer<typeof createBaseVersionSchema>): Promise<JobBaseVersion> {
    return this.local.createBaseVersion(actor, id, body);
  }

  @Post('base-versions/:id/approve')
  approveBase(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<JobBaseVersion> {
    return this.local.approveBaseVersion(actor, id);
  }

  @Post('local-policies')
  approvePolicy(@CurrentActor() actor: Actor, @Body(new ZodPipe(approveLocalPolicySchema)) body: z.infer<typeof approveLocalPolicySchema>): Promise<LocalPolicyVersion> {
    return this.local.approvePolicy(actor, body);
  }

  @Post('applications/:id/local-cases')
  compute(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(computeLocalCaseSchema)) body: z.infer<typeof computeLocalCaseSchema>): Promise<LocalCase> {
    return this.local.computeCase(actor, id, body);
  }

  @Post('local-cases/:id/decision')
  decide(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(localDecisionSchema)) body: z.infer<typeof localDecisionSchema>): Promise<LocalCase> {
    return this.local.reviewDecide(actor, id, body);
  }

  @Get('applications/:id/local-case')
  verifierCase(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<LocalCase | undefined> {
    return this.local.getCaseForVerifier(actor, id);
  }

  @Get('applications/:id/local-status')
  status(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<LocalStatusView> {
    return this.local.getStatus(actor, id);
  }
}
