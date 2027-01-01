import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { makeTestApp, type TestContext } from './helpers';
import { totpCodeAt } from '../src/totp';
import { roleHasCapability } from '../src/rbac';

let ctx: TestContext;
afterEach(async () => {
  if (ctx) await ctx.close();
});

const A = { email: 'ada@example.org', secret: 'pw-a', subject: 'acct_ada', emailVerified: true };
const B = { email: 'ben@example.org', secret: 'pw-b', subject: 'acct_ben', emailVerified: true };

const srv = (c: TestContext) => request(c.app.getHttpServer());
const signIn = (c: TestContext, email: string, secret: string) => srv(c).post('/auth/sandbox/sign-in').send({ email, secret });

describe('JNN-R RBAC + ABAC (R-T25, R-T19, R32)', () => {
  it('R-T25: a staff role can only be taken by invitation and only after MFA', async () => {
    ctx = await makeTestApp([A]);
    const tenant = await ctx.addTenant('JNN Ops');
    const inviteToken = await ctx.addInvitation(tenant.id, 'recruiter');

    const si = await signIn(ctx, 'ada@example.org', 'pw-a');
    const token = si.body.token as string;

    const redeem = await srv(ctx).post('/api/v1/identity/invitations/redeem').set('Authorization', `Bearer ${token}`).send({ token: inviteToken });
    expect(redeem.status).toBe(201);
    expect(redeem.body).toMatchObject({ role: 'recruiter', status: 'pending_mfa' });

    // Staff session is unusable on protected routes until MFA is satisfied.
    const blocked = await srv(ctx).get('/api/v1/identity/me').set('Authorization', `Bearer ${token}`);
    expect(blocked.status).toBe(403);

    const enroll = await srv(ctx).post('/api/v1/identity/mfa/enroll').set('Authorization', `Bearer ${token}`);
    expect(enroll.status).toBe(201);
    const secret = enroll.body.secret as string;

    const code = totpCodeAt(secret, Math.floor(ctx.now().getTime() / 1000));
    const verify = await srv(ctx).post('/api/v1/identity/mfa/verify').set('Authorization', `Bearer ${token}`).send({ code });
    expect(verify.status).toBe(201);
    expect(verify.body).toMatchObject({ role: 'recruiter', status: 'active' });

    const me = await srv(ctx).get('/api/v1/identity/me').set('Authorization', `Bearer ${token}`);
    expect(me.status).toBe(200);
    expect(me.body.role).toBe('recruiter');
  });

  it('R-T25: a candidate cannot self-provision a staff role (no endpoint; membership stays candidate)', async () => {
    ctx = await makeTestApp([A]);
    const tenant = await ctx.addTenant('JNN Ops');
    const si = await signIn(ctx, 'ada@example.org', 'pw-a');
    const token = si.body.token as string;

    const prov = await srv(ctx).post('/api/v1/identity/membership').set('Authorization', `Bearer ${token}`).send({ tenantId: tenant.id, acceptTerms: true });
    expect(prov.body.role).toBe('candidate');

    // A wrong MFA code on a candidate session is a validation error, not an elevation.
    const enroll = await srv(ctx).post('/api/v1/identity/mfa/enroll').set('Authorization', `Bearer ${token}`);
    expect(enroll.status).toBe(422);

    // Capability matrix: candidate holds only self-service.
    expect(roleHasCapability('candidate', 'review:decide')).toBe(false);
    expect(roleHasCapability('candidate', 'candidate:self')).toBe(true);
  });

  it('R-T19: a subject cannot bind to another subject\'s membership', async () => {
    ctx = await makeTestApp([A, B]);
    const tenant = await ctx.addTenant('JNN Ops');

    const siB = await signIn(ctx, 'ben@example.org', 'pw-b');
    const provB = await srv(ctx).post('/api/v1/identity/membership').set('Authorization', `Bearer ${siB.body.token}`).send({ tenantId: tenant.id, acceptTerms: true });
    const bMembership = provB.body.id as string;

    const siA = await signIn(ctx, 'ada@example.org', 'pw-a');
    const steal = await srv(ctx).post('/auth/sandbox/select').set('Authorization', `Bearer ${siA.body.token}`).send({ membershipId: bMembership });
    expect(steal.status).toBe(404);
  });

  it('R32: sign-out revokes the session immediately', async () => {
    ctx = await makeTestApp([A]);
    const tenant = await ctx.addTenant('JNN Ops');
    const si = await signIn(ctx, 'ada@example.org', 'pw-a');
    const token = si.body.token as string;
    await srv(ctx).post('/api/v1/identity/membership').set('Authorization', `Bearer ${token}`).send({ tenantId: tenant.id, acceptTerms: true });

    expect((await srv(ctx).get('/api/v1/identity/me').set('Authorization', `Bearer ${token}`)).status).toBe(200);
    const out = await srv(ctx).post('/auth/sign-out').set('Authorization', `Bearer ${token}`);
    expect(out.status).toBe(201);
    expect(out.body.revoked).toBeGreaterThanOrEqual(1);
    expect((await srv(ctx).get('/api/v1/identity/me').set('Authorization', `Bearer ${token}`)).status).toBe(403);
  });
});
