import { Body, Controller, Get, Headers, Inject, Post } from '@nestjs/common';
import { Actor, CurrentActor, Public } from './auth';
import { IdentityService, type MembershipView, type SignInResult } from './identity.service';
import {
  ZodPipe,
  mfaVerifySchema,
  provisionCandidateSchema,
  redeemInvitationSchema,
  selectMembershipSchema,
  signInSchema,
  type ProvisionCandidateBody,
  type SignInBody,
} from './schemas';

/**
 * Identity routes (R31–R32, §14.7). Sign-in and the binding routes run before a membership
 * exists, so they are @Public and resolve the subject session from the bearer manually; the
 * guard protects everything else. Authorisation is always derived server-side from the
 * membership, never from the token body.
 */
@Controller()
export class IdentityController {
  constructor(@Inject(IdentityService) private readonly identity: IdentityService) {}

  @Public()
  @Post('auth/sandbox/sign-in')
  signIn(@Body(new ZodPipe(signInSchema)) body: SignInBody): Promise<SignInResult> {
    return this.identity.signIn(body.email, body.secret);
  }

  @Public()
  @Post('auth/sandbox/select')
  async select(
    @Headers('authorization') auth: string | undefined,
    @Body(new ZodPipe(selectMembershipSchema)) body: { membershipId: string },
  ): Promise<MembershipView> {
    const session = await this.identity.requireSubjectSession(auth);
    return this.identity.select(session, body.membershipId);
  }

  @Public()
  @Post('api/v1/identity/membership')
  async provision(
    @Headers('authorization') auth: string | undefined,
    @Body(new ZodPipe(provisionCandidateSchema)) body: ProvisionCandidateBody,
  ): Promise<MembershipView> {
    const session = await this.identity.requireSubjectSession(auth);
    return this.identity.provisionCandidate(session, body.tenantId, body.acceptTerms);
  }

  @Public()
  @Post('api/v1/identity/invitations/redeem')
  async redeem(
    @Headers('authorization') auth: string | undefined,
    @Body(new ZodPipe(redeemInvitationSchema)) body: { token: string },
  ): Promise<MembershipView> {
    const session = await this.identity.requireSubjectSession(auth);
    return this.identity.redeemInvitation(session, body.token);
  }

  @Public()
  @Post('api/v1/identity/mfa/enroll')
  async mfaEnroll(@Headers('authorization') auth: string | undefined): Promise<{ secret: string; otpauthUri: string }> {
    const session = await this.identity.requireSubjectSession(auth);
    return this.identity.mfaEnroll(session);
  }

  @Public()
  @Post('api/v1/identity/mfa/verify')
  async mfaVerify(
    @Headers('authorization') auth: string | undefined,
    @Body(new ZodPipe(mfaVerifySchema)) body: { code: string },
  ): Promise<MembershipView> {
    const session = await this.identity.requireSubjectSession(auth);
    return this.identity.mfaVerify(session, body.code);
  }

  /** The current actor's membership. Guarded: requires an active (and for staff, MFA-cleared) session. */
  @Get('api/v1/identity/me')
  me(@CurrentActor() actor: Actor): Promise<MembershipView> {
    return this.identity.membershipById(actor.membershipId);
  }

  @Post('auth/sign-out')
  async signOut(@CurrentActor() actor: Actor): Promise<{ revoked: number }> {
    const revoked = await this.identity.revokeAllSessions(actor.subject);
    return { revoked };
  }
}
