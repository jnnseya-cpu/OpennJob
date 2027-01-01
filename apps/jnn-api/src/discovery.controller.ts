import { Body, Controller, Get, Inject, Param, Post, Query } from '@nestjs/common';
import type { z } from 'zod';
import { Actor, CurrentActor, Public } from './auth';
import { DiscoveryService, type PublicJobCard } from './discovery.service';
import type { PublicJobProjection, WorkArrangementVersion } from './discovery-types';
import { ZodPipe, draftWorkArrangementSchema, publishProjectionSchema } from './schemas';

/**
 * V6/V7 work arrangement, public projection and faceted discovery (§19). Staff routes manage the
 * versioned work arrangement, approve the public pay projection and publish the projection; the
 * public routes are unauthenticated discovery over the approved projection only.
 */
@Controller()
export class DiscoveryController {
  constructor(@Inject(DiscoveryService) private readonly discovery: DiscoveryService) {}

  @Post('api/v1/requisitions/:id/work-arrangements')
  draft(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(draftWorkArrangementSchema)) body: z.infer<typeof draftWorkArrangementSchema>): Promise<WorkArrangementVersion> {
    return this.discovery.draftWorkArrangement(actor, id, body);
  }

  @Post('api/v1/work-arrangements/:id/approve')
  approveArrangement(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<WorkArrangementVersion> {
    return this.discovery.approveWorkArrangement(actor, id);
  }

  @Post('api/v1/jobs/:id/pay-publication')
  approvePay(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: unknown): Promise<{ id: string }> {
    return this.discovery.approvePayPublication(actor, id, (body ?? {}) as Record<string, unknown>);
  }

  @Post('api/v1/jobs/:id/projection/publish')
  publishProjection(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(publishProjectionSchema)) body: z.infer<typeof publishProjectionSchema>): Promise<PublicJobProjection> {
    return this.discovery.publishProjection(actor, id, body);
  }

  @Post('api/v1/jobs/:id/projection/close')
  closeProjection(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<{ closed: true }> {
    return this.discovery.closeProjection(actor, id).then(() => ({ closed: true as const }));
  }

  @Public()
  @Post('public/v2/jobs/search')
  search(@Body() body: unknown): Promise<{ jobs: PublicJobCard[]; total: number }> {
    return this.discovery.search(body ?? {});
  }

  @Public()
  @Post('public/v2/job-facets')
  facets(@Body() body: unknown): Promise<Record<string, Record<string, number>>> {
    return this.discovery.facets(body ?? {});
  }

  @Public()
  @Get('public/v2/unsubscribe')
  unsubscribe(@Query('token') token: string | undefined): Promise<{ unsubscribed: boolean }> {
    return this.discovery.unsubscribe(token ?? '');
  }
}
