import { Body, Controller, Get, Headers, Inject, Param, Post } from '@nestjs/common';
import type { z } from 'zod';
import { Actor, CurrentActor, JNN_DEPS } from './auth';
import type { JnnDeps } from './deps';
import { idempotent } from './command';
import { JobService } from './job.service';
import type { Job } from './job-types';
import { ZodPipe, closeJobSchema, publishJobSchema } from './schemas';

type PublishBody = z.infer<typeof publishJobSchema>;

/** Staff publishing routes (R03, §9). */
@Controller('api/v1')
export class JobsController {
  constructor(
    @Inject(JobService) private readonly jobs: JobService,
    @Inject(JNN_DEPS) private readonly deps: JnnDeps,
  ) {}

  @Post('requisitions/:id/publish')
  publish(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Headers('idempotency-key') idem: string | undefined,
    @Body(new ZodPipe(publishJobSchema)) body: PublishBody,
  ): Promise<Job> {
    return idempotent(this.deps, actor, 'POST /requisitions/publish', idem, { id, ...body }, () =>
      this.jobs.publish(actor, id, { summary: body.summary, location: body.location, workMode: body.workMode, contractType: body.contractType, channels: body.channels }),
    );
  }

  @Post('jobs/:id/close')
  close(@CurrentActor() actor: Actor, @Param('id') id: string, @Body(new ZodPipe(closeJobSchema)) body: { reason: string }): Promise<Job> {
    return this.jobs.close(actor, id, body.reason);
  }

  @Get('jobs/:id')
  getJob(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<Job> {
    return this.jobs.getForStaff(actor, id);
  }
}
