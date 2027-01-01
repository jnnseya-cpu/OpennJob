import { describe, expect, it } from 'vitest';
import { AdminService } from '../src/admin.service';
import { totpCodeAt } from '../src/totp';
import { createTestApp, testConfig, NOW } from './helpers';
import type { TestApp } from './helpers';

/**
 * The admin-account realm (a separate identity from users): password + TOTP MFA, its own token
 * audience, and a human admin who can work the operator controls through their own account.
 */

const ADMIN_EMAIL = 'ops@example.org';
const ADMIN_PASSWORD = 'a long fictional admin passphrase';
const CODE_AT_NOW = (secret: string) => totpCodeAt(secret, Math.floor(Date.parse(NOW) / 1000));

async function seededApp(): Promise<TestApp> {
  const t = await createTestApp({ config: testConfig({ adminEmail: ADMIN_EMAIL, adminPassword: ADMIN_PASSWORD }) });
  await t.app.get(AdminService).seedFirstAdmin();
  return t;
}

describe('admin accounts', () => {
  it('seeds one admin, enrols MFA at first sign-in, then requires password + code, and is a separate realm', async () => {
    const t = await seededApp();
    try {
      // Exactly one admin, created without MFA.
      expect(await t.deps.repository.countAdmins()).toBe(1);

      // Wrong password is refused, with no hint that the address exists.
      await t.raw().post('/admin/auth/login').send({ email: ADMIN_EMAIL, password: 'wrong password entirely' }).expect(401);

      // First sign-in: correct password, but MFA is not set up yet -> an enrolment challenge + secret.
      const enrolChallenge = (await t.raw().post('/admin/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }).expect(200)).body as { mfa: string; enrollToken: string; secret: string; otpauthUri: string };
      expect(enrolChallenge.mfa).toBe('enroll');
      expect(enrolChallenge.otpauthUri).toContain('otpauth://totp/');

      // A wrong code does not enrol.
      await t.raw().post('/admin/auth/enroll').send({ enrollToken: enrolChallenge.enrollToken, code: '000000' }).expect(401);

      // The right code enrols and returns a full admin token.
      const enrolled = (await t.raw().post('/admin/auth/enroll').send({ enrollToken: enrolChallenge.enrollToken, code: CODE_AT_NOW(enrolChallenge.secret) }).expect(200)).body as { accessToken: string; admin: { id: string; email: string } };
      expect(enrolled.admin.email).toBe(ADMIN_EMAIL);
      const admin = t.as(enrolled.accessToken);

      // The admin token opens the admin account route...
      expect((await admin.get('/admin/account').expect(200)).body).toMatchObject({ email: ADMIN_EMAIL, mfaEnabled: true });
      // ...and a human admin can reach the operator controls through their own account...
      await admin.get('/operator/status').expect(200);
      // ...but the admin token is NOT a user token: it opens no user route.
      await admin.get('/account').expect(401);
      await admin.get('/profile').expect(401);

      // A user's token is not an admin token either.
      await t.api.get('/admin/account').expect(401);

      // Second sign-in (now enrolled): password gives a step-up challenge, exchanged with a code.
      const challenge = (await t.raw().post('/admin/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }).expect(200)).body as { mfa: string; challengeToken: string };
      expect(challenge.mfa).toBe('required');
      await t.raw().post('/admin/auth/mfa').send({ challengeToken: challenge.challengeToken, code: '000000' }).expect(401);
      const secret = enrolChallenge.secret;
      const full = (await t.raw().post('/admin/auth/mfa').send({ challengeToken: challenge.challengeToken, code: CODE_AT_NOW(secret) }).expect(200)).body as { accessToken: string };
      await t.as(full.accessToken).get('/admin/account').expect(200);

      // Seeding again does not add a second admin.
      await t.app.get(AdminService).seedFirstAdmin();
      expect(await t.deps.repository.countAdmins()).toBe(1);
    } finally {
      await t.app.close();
    }
  });

  it('does not seed an admin when the seed is unset, or when the password is too weak', async () => {
    const none = await createTestApp();
    try {
      await none.app.get(AdminService).seedFirstAdmin();
      expect(await none.deps.repository.countAdmins()).toBe(0);
    } finally {
      await none.app.close();
    }
    const weak = await createTestApp({ config: testConfig({ adminEmail: ADMIN_EMAIL, adminPassword: 'short' }) });
    try {
      await weak.app.get(AdminService).seedFirstAdmin();
      expect(await weak.deps.repository.countAdmins()).toBe(0); // refused: a guessable admin is worse than none
    } finally {
      await weak.app.close();
    }
  });
});
