import { Body, Controller, Get, Inject, Param, Post } from '@nestjs/common';
import type { z } from 'zod';
import { Actor, CurrentActor } from './auth';
import { StudioService } from './studio.service';
import { AssessmentDeliveryService } from './assessment-delivery.service';
import { MarkingService } from './marking.service';
import type { CriterionMarkRecord, ItemVersion, TestAssignment, TestFormVersion } from './studio-types';
import { ZodPipe, assignTestSchema, createFormSchema, createItemSchema, moderateMarkSchema } from './schemas';

type CreateItemBody = z.infer<typeof createItemSchema>;
type CreateFormBody = z.infer<typeof createFormSchema>;

/** Internal Test Studio + marking cockpit (R04, §14.7). All routes staff-scoped and tenant-checked. */
@Controller('api/v1')
export class StudioController {
  constructor(
    @Inject(StudioService) private readonly studio: StudioService,
    @Inject(AssessmentDeliveryService) private readonly delivery: AssessmentDeliveryService,
    @Inject(MarkingService) private readonly marking: MarkingService,
  ) {}

  @Post('requisitions/:id/items')
  createItem(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(createItemSchema)) body: CreateItemBody): Promise<ItemVersion> {
    return this.studio.createItem(actor, id, body);
  }

  @Post('items/:id/approve')
  approveItem(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ItemVersion> {
    return this.studio.approveItem(actor, id);
  }

  @Post('items/:id/retire')
  retireItem(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ItemVersion> {
    return this.studio.retireItem(actor, id);
  }

  @Post('requisitions/:id/test-forms')
  createForm(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(createFormSchema)) body: CreateFormBody): Promise<TestFormVersion> {
    return this.studio.createForm(actor, id, body);
  }

  @Post('test-forms/:id/approve')
  approveForm(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<TestFormVersion> {
    return this.studio.approveForm(actor, id);
  }

  @Post('applications/:id/test-assignments')
  assign(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body(new ZodPipe(assignTestSchema)) body: z.infer<typeof assignTestSchema>,
  ): Promise<TestAssignment> {
    return this.delivery.assign(actor, id, body.formVersionId, { dueAt: body.dueAt, accommodationCaseId: body.accommodationCaseId });
  }

  @Post('test-attempts/:id/mark')
  mark(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<CriterionMarkRecord[]> {
    return this.marking.markAttempt(actor, id);
  }

  @Post('applications/:id/marks')
  moderate(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body(new ZodPipe(moderateMarkSchema)) body: z.infer<typeof moderateMarkSchema>,
  ): Promise<CriterionMarkRecord> {
    return this.marking.moderate(actor, id, body);
  }

  @Get('applications/:id/marks')
  listMarks(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<CriterionMarkRecord[]> {
    return this.marking.listMarksForStaff(actor, id);
  }
}
