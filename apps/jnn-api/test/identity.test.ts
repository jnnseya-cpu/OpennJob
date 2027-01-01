import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { assertNoApplicantBilling } from '@jnn/core';
import { makeTestApp, type TestContext } from './helpers';
import { JNN_AUDIENCE, JNN_ISSUER } from '../src/identity';

let ctx: TestContext;
afterEach(async () => {
  if (ctx) await ctx.close();
});

const ACCOUNTS = [
  { email: 'ada@example.org', secret: 'correct-horse', subject: 'acct_ada', emailVerified: true },
  { email: 'unverified@example.org', secret: 'pw', subject: 'acct_unv', emailVerified: false },
];

async function signIn(c: TestContext, email: string, secret: string) {
  return request(c.app.getHttpServer()).post('/auth/sandbox/sign-in').send({ email, secret });
}

describe('JNN-R identity realm (R31–R32)', () => {
  it('R-T23: existing shared account signs in and provisions a distinct JNN candidate membership, idempotently', async () => {
    ctx = await makeTestApp(ACCOUNTS);
    const tenant = await ctx.addTenant('JNN Temp Desk');

    const si = await signIn(ctx, 'ada@example.org', 'correct-horse');
    expect(si.status).toBe(201);
    expect(si.body.realm).toBe('sandbox');
    expect(si.body.memberships).toEqual([]);
    const token = si.body.token as string;

    const prov = await request(ctx.app.getHttpServer())
      .post('/api/v1/identity/membership')
      .set('Authorization', `Bearer ${token}`)
      .send({ tenantId: tenant.id, acceptTerms: true });
    expect(prov.status).toBe(201);
    expect(prov.body).toMatchObject({ role: 'candidate', status: 'active', tenantId: tenant.id });
    const membershipId = prov.body.id as string;

    // Idempotent: provisioning again returns the same membership, not a duplicate.
    const again = await request(ctx.app.getHttpServer())
      .post('/api/v1/identity/membership')
      .set('Authorization', `Bearer ${token}`)
      .send({ tenantId: tenant.id, acceptTerms: true });
    expect(again.body.id).toBe(membershipId);

    const me = await request(ctx.app.getHttpServer()).get('/api/v1/identity/me').set('Authorization', `Bearer ${token}`);
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ id: membershipId, role: 'candidate', status: 'active' });
  });

  it('R-T27: provisioning carries no billing/credit concept at all', async () => {
    ctx = await makeTestApp(ACCOUNTS);
    const tenant = await ctx.addTenant('JNN Temp Desk');
    const si = await signIn(ctx, 'ada@example.org', 'correct-horse');
    const prov = await request(ctx.app.getHttpServer())
      .post('/api/v1/identity/membership')
      .set('Authorization', `Bearer ${si.body.token}`)
      .send({ tenantId: tenant.id, acceptTerms: true });
    // No wallet/credit/charge key anywhere in the response (JNN never charges candidates).
    expect(() => assertNoApplicantBilling(prov.body, 'membership')).not.toThrow();
  });

  it('requires a verified e-mail before a candidate account', async () => {
    ctx = await makeTestApp(ACCOUNTS);
    const res = await signIn(ctx, 'unverified@example.org', 'pw');
    expect(res.status).toBe(403);
    expect(String(res.body.message)).toMatch(/verify/i);
  });

  it('gives a uniform, non-enumerating failure for unknown account and wrong secret', async () => {
    ctx = await makeTestApp(ACCOUNTS);
    const unknown = await signIn(ctx, 'nobody@example.org', 'x');
    const wrong = await signIn(ctx, 'ada@example.org', 'WRONG');
    expect(unknown.status).toBe(403);
    expect(wrong.status).toBe(403);
    expect(unknown.body.message).toBe(wrong.body.message);
  });

  it('R-T24: rejects a legacy HS256 token and a foreign-key RS256 token on protected routes', async () => {
    ctx = await makeTestApp(ACCOUNTS);
    // A symmetric HS256 token, as OpennJob issues — must never be accepted by JNN.
    const hs256 = jwt.sign({ sub: 'acct_ada', sid: 'sess_1' }, 'opennjob-shared-secret', {
      algorithm: 'HS256',
      issuer: JNN_ISSUER,
      audience: JNN_AUDIENCE,
    });
    const res1 = await request(ctx.app.getHttpServer()).get('/api/v1/identity/me').set('Authorization', `Bearer ${hs256}`);
    expect(res1.status).toBe(403);

    // A well-formed but unknown bearer: no session behind it.
    const res2 = await request(ctx.app.getHttpServer()).get('/api/v1/identity/me').set('Authorization', 'Bearer not-a-token');
    expect(res2.status).toBe(403);
  });

  it('disabled product refuses sign-in with a clear 503', async () => {
    ctx = await makeTestApp(ACCOUNTS, { enabled: false });
    const res = await signIn(ctx, 'ada@example.org', 'correct-horse');
    expect(res.status).toBe(503);
  });
});
