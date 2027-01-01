import { Body, Controller, Get, Headers, Inject, Param, Post, Query } from '@nestjs/common';
import { JNN_DEPS, Public } from './auth';
import type { JnnDeps } from './deps';
import { JnnError, disabled } from './errors';
import { ApplicationService } from './application.service';
import { IdentityService } from './identity.service';
import { JobService, type PublicJobView } from './job.service';
import { RateLimiter } from './ratelimit';
import type { Application } from './job-types';
import { ZodPipe, applySchema } from './schemas';
import type { z } from 'zod';

type ApplyBody = z.infer<typeof applySchema>;

/**
 * The public, unauthenticated JNN Workforce Solutions job board, plus candidate application
 * intake (R03, §8). The board shows only live jobs with no personalised exclusion. Applying
 * needs a signed-in shared account (subject session), an accepted notice, and is rate-limited
 * for abuse protection — a block is a retryable 429, never a lost application (R-T44).
 */
@Controller()
export class PublicController {
  private readonly applyLimiter: RateLimiter;

  constructor(
    @Inject(JobService) private readonly jobs: JobService,
    @Inject(ApplicationService) private readonly applications: ApplicationService,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(JNN_DEPS) private readonly deps: JnnDeps,
  ) {
    this.applyLimiter = new RateLimiter({ max: 30, windowMs: 60_000, now: () => this.deps.clock().getTime() });
  }

  @Public()
  @Get('public/v1/jobs')
  list(
    @Query('role') role: string | undefined,
    @Query('location') location: string | undefined,
    @Query('workMode') workMode: string | undefined,
    @Query('contractType') contractType: string | undefined,
    @Query('q') q: string | undefined,
  ): Promise<PublicJobView[]> {
    if (!this.deps.config.enabled) throw disabled('JNN-R is not enabled in this environment.');
    const mode = workMode === 'ONSITE' || workMode === 'HYBRID' || workMode === 'REMOTE' ? workMode : undefined;
    return this.jobs.searchPublic({ role, location, workMode: mode, contractType, q });
  }

  @Public()
  @Get('public/v1/jobs/:id')
  detail(@Param('id') id: string): Promise<PublicJobView> {
    return this.jobs.getPublic(id);
  }

  @Public()
  @Post('public/v1/jobs/:id/applications')
  async apply(
    @Param('id') id: string,
    @Headers('authorization') auth: string | undefined,
    @Body(new ZodPipe(applySchema)) body: ApplyBody,
  ): Promise<Application> {
    const session = await this.identity.requireSubjectSession(auth);
    if (!this.applyLimiter.allow(`apply:${session.subject}`)) throw new JnnError('RATE_LIMITED', 'Too many applications; please retry shortly');
    return this.applications.apply(session, id, {
      intakeMode: body.intakeMode,
      acceptTerms: body.acceptTerms,
      accessibilitySupport: body.accessibilitySupport,
    });
  }

  @Public()
  @Post('public/v1/applications/:id/submit')
  async submit(@Param('id') id: string, @Headers('authorization') auth: string | undefined): Promise<Application> {
    const session = await this.identity.requireSubjectSession(auth);
    return this.applications.submit(session, id);
  }
}
