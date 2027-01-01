import { Body, Controller, Get, Headers, Inject, Param, Post } from '@nestjs/common';
import type { z } from 'zod';
import { Actor, CurrentActor, JNN_DEPS } from './auth';
import type { JnnDeps } from './deps';
import { expectedVersion, idempotent } from './command';
import { RequisitionService } from './requisition.service';
import { RubricService } from './rubric.service';
import type { AdRevision, QuoteRequest, Requisition, RubricVersion } from './crm-types';
import {
  ZodPipe,
  approveQuoteSchema,
  attachMandateSchema,
  createAdSchema,
  createQuoteSchema,
  createRequisitionSchema,
  createRubricSchema,
} from './schemas';

type CreateRequisitionBody = z.infer<typeof createRequisitionSchema>;
type CreateQuoteBody = z.infer<typeof createQuoteSchema>;
type ApproveQuoteBody = z.infer<typeof approveQuoteSchema>;
type CreateRubricBody = z.infer<typeof createRubricSchema>;
type CreateAdBody = z.infer<typeof createAdSchema>;

/** Requisition, quote, rubric and advert routes (R02, §9). */
@Controller('api/v1')
export class RequisitionController {
  constructor(
    @Inject(RequisitionService) private readonly requisitions: RequisitionService,
    @Inject(RubricService) private readonly rubrics: RubricService,
    @Inject(JNN_DEPS) private readonly deps: JnnDeps,
  ) {}

  @Post('requisitions')
  createRequisition(
    @CurrentActor() actor: Actor,
    @Headers('idempotency-key') idem: string | undefined,
    @Body(new ZodPipe(createRequisitionSchema)) body: CreateRequisitionBody,
  ): Promise<Requisition> {
    return idempotent(this.deps, actor, 'POST /requisitions', idem, body, () =>
      this.requisitions.createRequisition(actor, {
        clientId: body.clientId,
        roleTitle: body.roleTitle,
        hours: body.hours,
        startDate: body.startDate ?? null,
        endDate: body.endDate ?? null,
        requirements: body.requirements,
        payBasis: body.payBasis,
        advertisedRate: body.advertisedRate ?? null,
        source: body.source,
      }),
    );
  }

  @Get('requisitions/:id')
  getRequisition(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<Requisition> {
    return this.requisitions.getRequisition(actor, id);
  }

  @Post('requisitions/:id/mandate')
  attachMandate(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body(new ZodPipe(attachMandateSchema)) body: { mandateId: string },
  ): Promise<Requisition> {
    return this.requisitions.attachMandate(actor, id, body.mandateId);
  }

  @Post('requisitions/:id/quote-requests')
  createQuote(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Headers('idempotency-key') idem: string | undefined,
    @Body(new ZodPipe(createQuoteSchema)) body: CreateQuoteBody,
  ): Promise<QuoteRequest> {
    return idempotent(this.deps, actor, 'POST /requisitions/quote-requests', idem, { id, ...body }, () =>
      this.requisitions.createQuoteRequest(actor, id, {
        route: body.route,
        rateInputs: body.rateInputs,
        externalQuoteReference: body.externalQuoteReference,
      }),
    );
  }

  @Post('quote-requests/:id/approve')
  approveQuote(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodPipe(approveQuoteSchema)) body: ApproveQuoteBody,
  ): Promise<QuoteRequest> {
    return this.requisitions.approveQuote(actor, id, { approvedRate: body.approvedRate, validUntil: body.validUntil }, expectedVersion(ifMatch));
  }

  @Post('requisitions/:id/approve')
  approveRequisition(@CurrentActor() actor: Actor, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined): Promise<Requisition> {
    return this.requisitions.approveRequisition(actor, id, expectedVersion(ifMatch));
  }

  @Post('requisitions/:id/rubrics')
  createRubric(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Headers('idempotency-key') idem: string | undefined,
    @Body(new ZodPipe(createRubricSchema)) body: CreateRubricBody,
  ): Promise<RubricVersion> {
    return idempotent(this.deps, actor, 'POST /requisitions/rubrics', idem, { id, ...body }, () =>
      this.rubrics.createRubric(actor, id, { purpose: body.purpose, sections: body.sections, criteria: body.criteria }),
    );
  }

  @Post('rubrics/:id/approve')
  approveRubric(@CurrentActor() actor: Actor, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined): Promise<RubricVersion> {
    return this.rubrics.approveRubric(actor, id, expectedVersion(ifMatch));
  }

  @Post('requisitions/:id/ad-revisions')
  createAd(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Headers('idempotency-key') idem: string | undefined,
    @Body(new ZodPipe(createAdSchema)) body: CreateAdBody,
  ): Promise<AdRevision> {
    return idempotent(this.deps, actor, 'POST /requisitions/ad-revisions', idem, { id, ...body }, () =>
      this.requisitions.createAdRevision(actor, id, { locale: body.locale, text: body.text, rubricVersionId: body.rubricVersionId }),
    );
  }
}
