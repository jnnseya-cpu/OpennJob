import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { EmailTakenError, SYSTEM_USER_ID } from '@opennjob/core';
import type { User } from '@opennjob/core';
import { createHash, randomBytes } from 'node:crypto';
import { hashPassword, passwordProblems, passwordVersion, signAccessToken, verifyPassword } from './auth';
import { DEPS } from './deps';
import type { OpennJobDeps } from './deps';
import type { ChangeEmailInput, ChangePasswordInput, DeleteAccountInput, ForgotPasswordInput, LoginInput, RegisterInput, ResetPasswordInput, VerifyEmailInput, RefreshInput } from './schemas';

const VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
/** "Keep me signed in" lasts 60 days from the last use. */
const REFRESH_TTL_MS = 60 * 24 * 60 * 60 * 1000;
/** A refresh token used again within this long is a second tab, not a copied token. */
const REUSE_GRACE_MS = 60_000;
const RESET_TTL_MS = 60 * 60 * 1000;
/** At most this many password-reset e-mails per address per window, so a victim cannot be flooded
 * with reset mail and the endpoint cannot be used to enumerate accounts at volume. */
const RESET_REQUEST_WINDOW_MS = 60 * 60 * 1000;
const RESET_REQUESTS_PER_WINDOW = 3;
const tokenHash = (token: string) => createHash('sha256').update(token, 'utf8').digest('hex');

/** What the API says about an account. Never the password hash. */
function publicUser(user: User) {
  return {
    id: user.id,
    email: user.email,
    createdAt: user.createdAt,
    emailVerified: Boolean(user.emailVerifiedAt),
    ...(user.emailVerifiedAt ? { emailVerifiedAt: user.emailVerifiedAt } : {}),
    consent: { acceptedTermsVersion: user.acceptedTermsVersion, acceptedPrivacyVersion: user.acceptedPrivacyVersion, acceptedAt: user.consentAt },
  };
}

@Injectable()
export class AccountService {
  /** Compared against when the email has no account, so a miss costs the same time as a wrong password. */
  private dummyHash: Promise<string> | undefined;

  constructor(@Inject(DEPS) private readonly deps: OpennJobDeps) {}

  private now(): string {
    return this.deps.clock().toISOString();
  }

  private token(user: User) {
    return signAccessToken(user.id, this.deps.config.jwtSecret, this.deps.config.jwtTtlSeconds, this.deps.clock(), passwordVersion(user.passwordHash));
  }

  /** The address a one-time link points at: the web app when its address is known, otherwise the token alone. */
  private link(path: string, token: string): string | undefined {
    const base = this.deps.config.brand?.appUrl;
    return base ? `${base.replace(/\/+$/, '')}/${path}/?token=${token}` : undefined;
  }

  /** A fresh one-time token: only its SHA-256 is stored. The token itself goes into one e-mail and nowhere else. */
  private async newToken(userId: string, kind: 'verify-email' | 'reset-password' | 'refresh', ttlMs: number): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const at = this.deps.clock();
    await this.deps.repository.saveAuthToken({ id: this.deps.newId(), userId, kind, tokenHash: tokenHash(token), expiresAt: new Date(at.getTime() + ttlMs).toISOString(), createdAt: at.toISOString() });
    return token;
  }

  private async sendVerification(user: User): Promise<void> {
    const token = await this.newToken(user.id, 'verify-email', VERIFY_TTL_MS);
    const link = this.link('verify-email', token);
    await this.deps.notifier?.sendDirect(user.id, 'account.email_verification_required', {
      text: link ? 'Confirm your address:' : `Your confirmation code: ${token}\nEnter it on the Verify e-mail page.`,
      html: link ? '<p>Confirm your address:</p>' : `<p>Your confirmation code:</p><p style="font-family:monospace;font-size:15px">${token}</p><p>Enter it on the Verify e-mail page.</p>`,
      ...(link ? { linkUrl: link } : {}),
    });
    await this.deps.eventBus.publish({ id: this.deps.newId(), type: 'auth.verification_sent', userId: user.id, occurredAt: this.now(), payload: {} });
  }

  versions() {
    return {
      termsVersion: this.deps.config.termsVersion,
      privacyVersion: this.deps.config.privacyVersion,
      registration: this.deps.config.registrationAllowlist.length > 0 ? ('invite' as const) : ('open' as const),
    };
  }

  async register(input: RegisterInput) {
    const { termsVersion, privacyVersion, registrationAllowlist } = this.deps.config;
    // Invite gate: when an allowlist is set, only those addresses may create an account. The email schema has already lower-cased it.
    if (registrationAllowlist.length > 0 && !registrationAllowlist.includes(input.email)) {
      throw new ForbiddenException('Registration is currently by invitation only');
    }
    // Consent is to a named version. Accepting some other version is not accepting this one.
    if (input.acceptedTermsVersion !== termsVersion || input.acceptedPrivacyVersion !== privacyVersion) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Registration needs acceptance of the current terms and privacy notice',
        current: { termsVersion, privacyVersion },
      });
    }
    const problems = passwordProblems(input.password, input.email);
    if (problems.length > 0) {
      throw new BadRequestException({ statusCode: 400, error: 'Bad Request', message: 'Validation failed', issues: problems.map((message) => ({ path: 'password', message })) });
    }
    const at = this.now();
    const user: User = {
      id: this.deps.newId(),
      email: input.email,
      passwordHash: await hashPassword(input.password, this.deps.config.bcryptRounds),
      createdAt: at,
      acceptedTermsVersion: input.acceptedTermsVersion,
      acceptedPrivacyVersion: input.acceptedPrivacyVersion,
      consentAt: at,
    };
    try {
      await this.deps.repository.createUser(user);
    } catch (err) {
      if (err instanceof EmailTakenError) throw new ConflictException('An account with this email address already exists');
      throw err;
    }
    await this.deps.eventBus.publish({ id: this.deps.newId(), type: 'account.registered', userId: user.id, occurredAt: at, payload: { termsVersion: user.acceptedTermsVersion, privacyVersion: user.acceptedPrivacyVersion } });
    await this.sendVerification(user);
    return { user: publicUser(user), ...this.token(user) };
  }

  async login(input: LoginInput) {
    const user = await this.deps.repository.getUserByEmail(input.email);
    this.dummyHash ??= hashPassword('not-a-real-password', this.deps.config.bcryptRounds);
    const ok = await verifyPassword(input.password, user?.passwordHash ?? (await this.dummyHash));
    // One message for "no such account" and "wrong password".
    if (!user || !ok) throw new UnauthorizedException('Email address or password is incorrect');
    await this.deps.eventBus.publish({ id: this.deps.newId(), type: 'account.signed_in', userId: user.id, occurredAt: this.now(), payload: { remember: input.remember === true } });
    return { user: publicUser(user), ...this.token(user), ...(input.remember ? { refreshToken: await this.newToken(user.id, 'refresh', REFRESH_TTL_MS) } : {}) };
  }

  /**
   * "Keep me signed in": a refresh token gives a new access token and a new refresh token. The old
   * one is used up (rotation), so a copied token works once at most; a used, revoked or expired
   * one is refused. A password reset or signing out revokes them all.
   */
  async refresh(input: RefreshInput) {
    const hash = tokenHash(input.refreshToken);
    const userId = await this.deps.repository.consumeAuthToken('refresh', hash, this.now());
    if (!userId) await this.onReuse(hash);
    const user = userId ? await this.deps.repository.getUserById(userId) : undefined;
    if (!user) throw new UnauthorizedException('Your session has ended. Sign in again.');
    return { user: publicUser(user), ...this.token(user), refreshToken: await this.newToken(user.id, 'refresh', REFRESH_TTL_MS) };
  }

  /**
   * A refresh token used again after it was replaced may have been copied: every kept sign-in of
   * that account ends. Two tabs refreshing at the same moment are not that, so a token used in the
   * last REUSE_GRACE_MS does not count.
   */
  private async onReuse(hash: string): Promise<void> {
    const used = await this.deps.repository.usedAuthToken('refresh', hash);
    if (!used || this.deps.clock().getTime() - Date.parse(used.usedAt) < REUSE_GRACE_MS) return;
    const revoked = await this.deps.repository.revokeAuthTokens(used.userId, 'refresh', this.now());
    if (revoked > 0) await this.deps.eventBus.publish({ id: this.deps.newId(), type: 'auth.refresh_reused', userId: used.userId, occurredAt: this.now(), payload: { revoked } });
  }

  /** Signing out: the refresh token, and with it every other one for this account, stops working. */
  async logout(input: RefreshInput) {
    const userId = await this.deps.repository.consumeAuthToken('refresh', tokenHash(input.refreshToken), this.now());
    if (userId) await this.deps.repository.revokeAuthTokens(userId, 'refresh', this.now());
    return { signedOut: true };
  }

  /** ACC-2: the link from the e-mail confirms the address. A used or expired link does nothing. */
  async verifyEmail(input: VerifyEmailInput) {
    const userId = await this.deps.repository.consumeAuthToken('verify-email', tokenHash(input.token), this.now());
    if (!userId) throw new BadRequestException('This link has expired or has already been used. Ask for a new one from Account.');
    await this.deps.repository.markEmailVerified(userId, this.now());
    await this.deps.eventBus.publish({ id: this.deps.newId(), type: 'account.email_verified', userId, occurredAt: this.now(), payload: {} });
    return { verified: true };
  }

  async resendVerification(userId: string) {
    const user = await this.mustGetUser(userId);
    if (user.emailVerifiedAt) return { verified: true, sent: false };
    const minute = Math.floor(this.deps.clock().getTime() / 60_000);
    if ((await this.deps.repository.hitRateLimit(`verify:${userId}`, new Date(minute * 60_000).toISOString())) > 1) throw new ConflictException('A link was sent less than a minute ago');
    await this.sendVerification(user);
    return { verified: false, sent: true };
  }

  /** ACC-3: always the same reply, so the answer never says whether an address has an account. */
  async forgotPassword(input: ForgotPasswordInput) {
    // A tight per-address cap (independent of the login limiter), counted for every address whether
    // or not it has an account: it bounds how many reset e-mails one address can be sent (no flooding
    // a victim) and how fast the endpoint can be probed. Over the cap, the reply is unchanged.
    const windowStart = new Date(Math.floor(this.deps.clock().getTime() / RESET_REQUEST_WINDOW_MS) * RESET_REQUEST_WINDOW_MS).toISOString();
    const withinCap = (await this.deps.repository.hitRateLimit(`reset-req:${input.email}`, windowStart)) <= RESET_REQUESTS_PER_WINDOW;
    const user = withinCap ? await this.deps.repository.getUserByEmail(input.email) : undefined;
    if (user) {
      const token = await this.newToken(user.id, 'reset-password', RESET_TTL_MS);
      const link = this.link('reset-password', token);
      await this.deps.notifier?.sendDirect(user.id, 'security.password_reset_link', {
        text: link ? 'Choose a new password:' : `Your reset code: ${token}\nEnter it on the Reset password page.`,
        html: link ? '<p>Choose a new password:</p>' : `<p>Your reset code:</p><p style="font-family:monospace;font-size:15px">${token}</p>`,
        ...(link ? { linkUrl: link } : {}),
      });
      await this.deps.eventBus.publish({ id: this.deps.newId(), type: 'auth.password_reset_requested', userId: user.id, occurredAt: this.now(), payload: {} });
    } else {
      // Comparable throwaway work when there is no account, so the response time does not by itself
      // reveal whether the address is registered.
      tokenHash(randomBytes(32).toString('base64url'));
    }
    return { sent: true };
  }

  async resetPassword(input: ResetPasswordInput) {
    const refuse = (problems: string[]) =>
      new BadRequestException({ statusCode: 400, error: 'Bad Request', message: 'Validation failed', issues: problems.map((message) => ({ path: 'password', message })) });
    // The rules that need no account are checked first, so a weak password does not use up the link.
    const early = passwordProblems(input.password);
    if (early.length > 0) throw refuse(early);
    const userId = await this.deps.repository.consumeAuthToken('reset-password', tokenHash(input.token), this.now());
    if (!userId) throw new BadRequestException('This link has expired or has already been used. Ask for a new one.');
    const user = await this.mustGetUser(userId);
    const problems = passwordProblems(input.password, user.email);
    if (problems.length > 0) throw refuse(problems);
    const hash = await hashPassword(input.password, this.deps.config.bcryptRounds);
    await this.deps.repository.updatePasswordHash(userId, hash);
    // Every "keep me signed in" device has to sign in again with the new password.
    await this.deps.repository.revokeAuthTokens(userId, 'refresh', this.now());
    // Any other outstanding reset links are spent too: a second e-mail, or an earlier one that
    // was exposed or forwarded, cannot set the password again now that this reset has succeeded.
    await this.deps.repository.revokeAuthTokens(userId, 'reset-password', this.now());
    // Following the link proves the address too.
    if (!user.emailVerifiedAt) await this.deps.repository.markEmailVerified(userId, this.now());
    await this.deps.eventBus.publish({ id: this.deps.newId(), type: 'account.password_changed', userId, occurredAt: this.now(), payload: {} });
    return { reset: true };
  }

  /** Change the password while signed in. The current password is required, so a borrowed access token alone cannot. */
  async changePassword(userId: string, input: ChangePasswordInput) {
    const user = await this.mustGetUser(userId);
    if (!(await verifyPassword(input.currentPassword, user.passwordHash))) throw new UnauthorizedException('Current password is incorrect');
    const problems = passwordProblems(input.newPassword, user.email);
    if (problems.length > 0) {
      throw new BadRequestException({ statusCode: 400, error: 'Bad Request', message: 'Validation failed', issues: problems.map((message) => ({ path: 'newPassword', message })) });
    }
    const hash = await hashPassword(input.newPassword, this.deps.config.bcryptRounds);
    await this.deps.repository.updatePasswordHash(userId, hash);
    // Every other "keep me signed in" device has to sign in again with the new password.
    await this.deps.repository.revokeAuthTokens(userId, 'refresh', this.now());
    await this.deps.eventBus.publish({ id: this.deps.newId(), type: 'account.password_changed', userId, occurredAt: this.now(), payload: {} });
    // The access token embeds the password version, so the one this session holds has just been
    // invalidated: return a fresh one so the person is not signed out by their own change.
    return { changed: true, ...this.token({ ...user, passwordHash: hash }) };
  }

  /** Change the e-mail address while signed in. The password is required; the new address starts unverified. */
  async changeEmail(userId: string, input: ChangeEmailInput) {
    const user = await this.mustGetUser(userId);
    if (!(await verifyPassword(input.password, user.passwordHash))) throw new UnauthorizedException('Password is incorrect');
    if (input.email === user.email) throw new BadRequestException('That is already your e-mail address');
    try {
      await this.deps.repository.updateEmail(userId, input.email);
    } catch (err) {
      if (err instanceof EmailTakenError) throw new ConflictException('An account with this email address already exists');
      throw err;
    }
    const { emailVerifiedAt: _was, ...rest } = user;
    const updated: User = { ...rest, email: input.email };
    await this.deps.eventBus.publish({ id: this.deps.newId(), type: 'account.email_changed', userId, occurredAt: this.now(), payload: {} });
    await this.sendVerification(updated);
    return { user: publicUser(updated) };
  }

  private async mustGetUser(userId: string): Promise<User> {
    const user = await this.deps.repository.getUserById(userId);
    if (!user) throw new UnauthorizedException('Missing or invalid bearer token');
    return user;
  }

  async me(userId: string) {
    return publicUser(await this.mustGetUser(userId));
  }

  /** Everything held about one account, as JSON (UK GDPR right of access / portability). */
  async exportAccount(userId: string) {
    const user = await this.mustGetUser(userId);
    const { repository, usageMeter } = this.deps;
    const data = {
      exportedAt: this.now(),
      user: publicUser(user),
      profile: (await repository.getProfile(userId)) ?? null,
      passport: (await repository.getPassport(userId)) ?? null,
      applications: await repository.listApplications(userId),
      events: await repository.listEvents(userId),
      usage: await usageMeter.list(userId),
      credits: await repository.listCreditEntries(userId),
      notifications: await repository.listNotifications(userId, 100_000),
      notificationDeliveries: await repository.listDeliveries(userId, 100_000),
      notificationPreferences: (await repository.getNotificationPreferences(userId)) ?? null,
      // OpennJob campaign career-campaign data is added to the export only when the feature is enabled,
      // so the existing export shape is unchanged for everyone else.
      ...(this.deps.config.careerCampaignEnabled
        ? {
            career: {
              campaigns: await repository.listCampaigns(userId),
              cvRevisions: await repository.listCvRevisions(userId),
              evidenceClaims: await repository.listEvidenceClaims(userId),
              opportunities: await repository.listOpportunities(userId),
              applicationLinks: await repository.listApplicationLinks(userId),
              milestones: await repository.listMilestones(userId),
            },
          }
        : {}),
    };
    await this.deps.eventBus.publish({ id: this.deps.newId(), type: 'account.exported', userId, occurredAt: this.now(), payload: {} });
    return data;
  }

  /**
   * Deletes the account and everything stored for it. Needs the password again, so a
   * borrowed or stolen access token alone cannot destroy someone's data.
   */
  async deleteAccount(userId: string, input: DeleteAccountInput) {
    const user = await this.mustGetUser(userId);
    if (!(await verifyPassword(input.password, user.passwordHash))) throw new UnauthorizedException('Password is incorrect');
    await this.deps.usageMeter.deleteForUser(userId);
    await this.deps.repository.deleteUser(userId);
    // Logged against no account: the id of a deleted account is not kept.
    await this.deps.eventBus.publish({ id: this.deps.newId(), type: 'account.deleted', userId: SYSTEM_USER_ID, occurredAt: this.now(), payload: {} });
    // Mandatory notice to the address the account had. Nothing about it is stored.
    await this.deps.notifier?.accountDeleted(user.email);
    return { deleted: true };
  }
}
