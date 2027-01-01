import { Body, Controller, Get, HttpCode, Inject, Post, UseGuards } from '@nestjs/common';
import { AuthRateLimitGuard, CurrentEmployer, EmployerAccount, Public } from './auth.guard';
import { EmployerService } from './employer.service';
import { ZodPipe } from './schemas';
import {
  employerBuyPackageSchema,
  employerLoginSchema,
  employerPostJobSchema,
  employerRegisterSchema,
  employerVerifyEmailSchema,
} from './employer.schemas';
import type { EmployerBuyPackageInput, EmployerLoginInput, EmployerPostJobInput, EmployerRegisterInput, EmployerVerifyEmailInput } from './employer.schemas';

/**
 * The employer-accounts realm (gated by OPENNJOB_EMPLOYER_ACCOUNTS_ENABLED; the service answers 404
 * when off). Distinct from the shared-key POST /employer/jobs operator route: these routes use the
 * employer's own account token (its own audience). Auth routes are public and rate-limited.
 */
@Controller('employer')
export class EmployerAccountController {
  constructor(@Inject(EmployerService) private readonly service: EmployerService) {}

  @Public()
  @UseGuards(AuthRateLimitGuard)
  @Post('auth/register')
  register(@Body(new ZodPipe(employerRegisterSchema)) body: EmployerRegisterInput) {
    return this.service.register(body);
  }

  @Public()
  @UseGuards(AuthRateLimitGuard)
  @Post('auth/login')
  @HttpCode(200)
  login(@Body(new ZodPipe(employerLoginSchema)) body: EmployerLoginInput) {
    return this.service.login(body);
  }

  @Public()
  @Post('auth/verify-email')
  @HttpCode(200)
  verifyEmail(@Body(new ZodPipe(employerVerifyEmailSchema)) body: EmployerVerifyEmailInput) {
    return this.service.verifyEmail(body);
  }

  /** Public package list with the server's configured VAT applied. */
  @Public()
  @Get('packages')
  packages() {
    return this.service.packages();
  }

  @EmployerAccount()
  @Get('me')
  me(@CurrentEmployer() employerId: string) {
    return this.service.me(employerId);
  }

  @EmployerAccount()
  @Post('me/free-post')
  @HttpCode(200)
  claimFreePost(@CurrentEmployer() employerId: string) {
    return this.service.claimFreePost(employerId);
  }

  @EmployerAccount()
  @Post('me/checkout')
  @HttpCode(200)
  buyPackage(@CurrentEmployer() employerId: string, @Body(new ZodPipe(employerBuyPackageSchema)) body: EmployerBuyPackageInput) {
    return this.service.buyPackage(employerId, body);
  }

  @EmployerAccount()
  @Post('me/jobs')
  postJob(@CurrentEmployer() employerId: string, @Body(new ZodPipe(employerPostJobSchema)) body: EmployerPostJobInput) {
    return this.service.postJob(employerId, body);
  }
}
