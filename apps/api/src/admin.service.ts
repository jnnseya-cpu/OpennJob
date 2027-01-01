import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { hashPassword, passwordProblems, passwordVersion, signAdminToken, verifyAdminToken, verifyPassword } from './auth';
import { newTotpSecret, otpauthUri, verifyTotp } from './totp';
import { DEPS } from './deps';
import type { OpennJobDeps } from './deps';
import type { AdminEnrollInput, AdminLoginInput, AdminMfaInput } from './schemas';

/** How long the intermediate sign-in tokens live, in seconds. */
const MFA_CHALLENGE_TTL = 300;
const ENROL_CHALLENGE_TTL = 600;

/**
 * The admin-account realm: sign-in with password, then TOTP MFA, then a full admin token.
 * Admins are a separate identity from users (see packages/core Admin, migration 010). This
 * service never reads or writes user data; an admin manages the platform, not a person's account.
 */
@Injectable()
export class AdminService {
  private dummyHash?: string;

  constructor(@Inject(DEPS) private readonly deps: OpennJobDeps) {}

  private get secret(): string {
    const s = this.deps.config.jwtSecret;
    if (!s) throw new UnauthorizedException('OPENNJOB_JWT_SECRET is not configured on the server');
    return s;
  }

  /** Spends roughly the same time as a real password check when no such admin exists (no account enumeration). */
  private async equalizeTiming(password: string): Promise<void> {
    this.dummyHash ??= await hashPassword('opennjob-unused-timing-value', this.deps.config.bcryptRounds);
    await verifyPassword(password, this.dummyHash);
  }

  /** Step 1: email + password. Returns an MFA challenge (enrolled) or an enrolment challenge (not yet). */
  async login(body: AdminLoginInput) {
    const email = body.email.trim().toLowerCase();
    const admin = await this.deps.repository.getAdminByEmail(email);
    if (!admin) {
      await this.equalizeTiming(body.password);
      throw new UnauthorizedException('Incorrect email address or password');
    }
    if (!(await verifyPassword(body.password, admin.passwordHash))) {
      throw new UnauthorizedException('Incorrect email address or password');
    }
    const pwv = passwordVersion(admin.passwordHash);
    const now = this.deps.clock();
    if (admin.mfaEnabled) {
      const token = signAdminToken('2fa', admin.id, this.secret, MFA_CHALLENGE_TTL, now, pwv);
      return { mfa: 'required' as const, challengeToken: token.accessToken };
    }
    // Not enrolled yet: hand out a fresh secret in a short-lived token. It is persisted only once
    // a code confirms it (enrol), so a half-set-up secret is never written.
    const sec = newTotpSecret();
    const token = signAdminToken('enroll', admin.id, this.secret, ENROL_CHALLENGE_TTL, now, pwv, { sec });
    return { mfa: 'enroll' as const, enrollToken: token.accessToken, secret: sec, otpauthUri: otpauthUri(sec, admin.email) };
  }

  /** Step 2a (already enrolled): exchange the MFA challenge + a current code for a full admin token. */
  async verifyMfa(body: AdminMfaInput) {
    const now = this.deps.clock();
    const check = verifyAdminToken('2fa', body.challengeToken, this.secret, now);
    if (!check.ok) throw new UnauthorizedException('Your sign-in has timed out. Start again.');
    const admin = await this.deps.repository.getAdminById(check.adminId);
    if (!admin || !admin.mfaEnabled || !admin.mfaSecret) throw new UnauthorizedException('Your sign-in has timed out. Start again.');
    if (check.pwv !== passwordVersion(admin.passwordHash)) throw new UnauthorizedException('Your sign-in has timed out. Start again.');
    if (!verifyTotp(admin.mfaSecret, body.code, now)) throw new UnauthorizedException('That authentication code is not right.');
    return this.issue(admin.id, admin.email, admin.passwordHash);
  }

  /** Step 2b (first sign-in): confirm the proposed secret with a code, store it, and issue a full token. */
  async enroll(body: AdminEnrollInput) {
    const now = this.deps.clock();
    const check = verifyAdminToken('enroll', body.enrollToken, this.secret, now);
    if (!check.ok || !check.sec) throw new UnauthorizedException('Your sign-in has timed out. Start again.');
    const admin = await this.deps.repository.getAdminById(check.adminId);
    if (!admin) throw new UnauthorizedException('Your sign-in has timed out. Start again.');
    if (admin.mfaEnabled) throw new UnauthorizedException('Two-factor authentication is already set up. Sign in with your code.');
    if (check.pwv !== passwordVersion(admin.passwordHash)) throw new UnauthorizedException('Your sign-in has timed out. Start again.');
    if (!verifyTotp(check.sec, body.code, now)) throw new UnauthorizedException('That authentication code is not right.');
    await this.deps.repository.setAdminMfa(admin.id, check.sec, true);
    return this.issue(admin.id, admin.email, admin.passwordHash);
  }

  /** The signed-in admin's own details (no user data). */
  async me(adminId: string) {
    const admin = await this.deps.repository.getAdminById(adminId);
    if (!admin) throw new UnauthorizedException('Missing or invalid bearer token');
    return { id: admin.id, email: admin.email, mfaEnabled: admin.mfaEnabled, createdAt: admin.createdAt };
  }

  private issue(id: string, email: string, passwordHash: string) {
    const token = signAdminToken('access', id, this.secret, this.deps.config.jwtTtlSeconds, this.deps.clock(), passwordVersion(passwordHash));
    this.deps.logger.info({ msg: 'admin signed in', adminId: id });
    return { ...token, admin: { id, email } };
  }

  /**
   * Seeds the first admin from OPENNJOB_ADMIN_EMAIL + OPENNJOB_ADMIN_PASSWORD, only when no admin
   * exists. The owner then signs in and is walked through MFA enrolment. Does nothing if the
   * variables are unset; refuses a weak seed password rather than create a guessable admin.
   */
  async seedFirstAdmin(): Promise<void> {
    const { adminEmail, adminPassword } = this.deps.config;
    if (!adminEmail || !adminPassword) return;
    if ((await this.deps.repository.countAdmins()) > 0) return;
    const problems = passwordProblems(adminPassword, adminEmail);
    if (problems.length > 0) {
      this.deps.logger.error({ msg: 'not seeding the first admin: OPENNJOB_ADMIN_PASSWORD is too weak', problems: problems.length });
      return;
    }
    const passwordHash = await hashPassword(adminPassword, this.deps.config.bcryptRounds);
    await this.deps.repository.createAdmin({ id: this.deps.newId(), email: adminEmail, passwordHash, createdAt: this.deps.clock().toISOString(), mfaEnabled: false });
    this.deps.logger.info({ msg: 'seeded the first admin account; it must enrol MFA at first sign-in' });
  }
}
