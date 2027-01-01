import { Body, Controller, Inject, Param, Post } from '@nestjs/common';
import type { z } from 'zod';
import { Actor, CurrentActor } from './auth';
import { PermanentService } from './permanent.service';
import type { FeeGuaranteeCase, PermanentHire, PermanentOffer, PlacementFeeObligation, RoleBlueprintV2, RouteApproval, TransferFeeAssessment } from './permanent-types';
import {
  ZodPipe,
  approveBlueprintV2Schema,
  approveRouteSchema,
  permanentStartSchema,
  employerDecisionSchema,
  extendPermanentOfferSchema,
  guaranteeCreditSchema,
  proposeFeeSchema,
  recordInvoiceSchema,
  transferAssessSchema,
} from './schemas';

/** Permanent / fixed-term / internal recruitment: routes, v2 blueprint, offers, handoff, fees (§16). Staff-scoped. */
@Controller('api/v1')
export class PermanentController {
  constructor(@Inject(PermanentService) private readonly perm: PermanentService) {}

  @Post('requisitions/:id/route-approval')
  approveRoute(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(approveRouteSchema)) body: z.infer<typeof approveRouteSchema>): Promise<RouteApproval> {
    return this.perm.approveRoute(actor, id, body);
  }

  @Post('requisitions/:id/blueprint-v2')
  approveBlueprint(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(approveBlueprintV2Schema)) body: z.infer<typeof approveBlueprintV2Schema>): Promise<RoleBlueprintV2> {
    return this.perm.approveBlueprintV2(actor, id, body);
  }

  @Post('applications/:id/permanent-offers')
  extendOffer(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(extendPermanentOfferSchema)) body: z.infer<typeof extendPermanentOfferSchema>): Promise<PermanentOffer> {
    return this.perm.extendOffer(actor, id, body);
  }

  @Post('permanent-hires/:id/employer-decision')
  employerDecision(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(employerDecisionSchema)) body: z.infer<typeof employerDecisionSchema>): Promise<PermanentHire> {
    return this.perm.employerDecision(actor, id, body.accepted);
  }

  @Post('permanent-hires/:id/readiness')
  beginReadiness(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<PermanentHire> {
    return this.perm.beginReadiness(actor, id);
  }

  @Post('permanent-hires/:id/ready')
  markReady(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<PermanentHire> {
    return this.perm.markReady(actor, id);
  }

  @Post('permanent-hires/:id/start')
  confirmStart(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(permanentStartSchema)) body: z.infer<typeof permanentStartSchema>): Promise<PermanentHire> {
    return this.perm.confirmStart(actor, id, body.startDate);
  }

  @Post('permanent-hires/:id/aftercare')
  aftercare(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<PermanentHire> {
    return this.perm.beginAftercare(actor, id);
  }

  @Post('permanent-hires/:id/guarantee-review')
  guaranteeReview(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<PermanentHire> {
    return this.perm.beginGuaranteeReview(actor, id);
  }

  @Post('permanent-hires/:id/close')
  close(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<PermanentHire> {
    return this.perm.closePlacement(actor, id);
  }

  @Post('permanent-hires/:id/fees')
  proposeFee(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(proposeFeeSchema)) body: z.infer<typeof proposeFeeSchema>): Promise<PlacementFeeObligation> {
    return this.perm.proposeFee(actor, id, body);
  }

  @Post('placement-fees/:id/invoice')
  recordInvoice(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(recordInvoiceSchema)) body: z.infer<typeof recordInvoiceSchema>): Promise<PlacementFeeObligation> {
    return this.perm.recordInvoice(actor, id, body.invoiceRef);
  }

  @Post('placement-fees/:id/guarantee')
  guaranteeCredit(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(guaranteeCreditSchema)) body: z.infer<typeof guaranteeCreditSchema>): Promise<FeeGuaranteeCase> {
    return this.perm.proposeGuaranteeCredit(actor, id, body);
  }

  @Post('applications/:id/transfer-assessment')
  transferAssess(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(transferAssessSchema)) body: z.infer<typeof transferAssessSchema>): Promise<TransferFeeAssessment> {
    return this.perm.assessTransfer(actor, id, body);
  }
}
