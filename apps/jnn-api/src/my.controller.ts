import { Controller, Get, Inject, Param } from '@nestjs/common';
import { Actor, CurrentActor } from './auth';
import { ApplicationService } from './application.service';
import type { Application } from './job-types';

/** A candidate's own applications (R03, §14.7). Scoped to the actor's subject — never another candidate. */
@Controller('api/v1/my')
export class MyController {
  constructor(@Inject(ApplicationService) private readonly applications: ApplicationService) {}

  @Get('applications')
  list(@CurrentActor() actor: Actor): Promise<Application[]> {
    return this.applications.listOwn(actor.subject);
  }

  @Get('applications/:id')
  get(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<Application> {
    return this.applications.getOwn(actor.subject, id);
  }
}
