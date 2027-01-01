import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { makeTestApp, type TestContext } from './helpers';
import { startServer, StartupError } from '../src/server';
import { silentLogger } from '../src/logging';

let ctx: TestContext | undefined;
afterEach(async () => {
  if (ctx) await ctx.close();
  ctx = undefined;
});

describe('JNN-R bootstrap (R01)', () => {
  it('serves health with the realm and flags always visible', async () => {
    ctx = await makeTestApp();
    const res = await request(ctx.app.getHttpServer()).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', product: 'JNN_R', enabled: true, realm: 'sandbox', liveSignupEnabled: false });
  });

  it('publishes a JWKS with an RS256 signing key', async () => {
    ctx = await makeTestApp();
    const res = await request(ctx.app.getHttpServer()).get('/.well-known/jwks.json');
    expect(res.status).toBe(200);
    expect(res.body.keys).toHaveLength(1);
    expect(res.body.keys[0]).toMatchObject({ kty: 'RSA', use: 'sig', alg: 'RS256' });
    expect(typeof res.body.keys[0].kid).toBe('string');
    // The private key is never exposed.
    expect(res.body.keys[0].d).toBeUndefined();
  });

  it('still starts when disabled, reporting enabled:false', async () => {
    ctx = await makeTestApp([], { enabled: false });
    const res = await request(ctx.app.getHttpServer()).get('/health');
    expect(res.body.enabled).toBe(false);
  });

  it('refuses to start in the live realm (no verified shared issuer yet)', async () => {
    await expect(startServer({ JNN_R_ENABLED: 'true', JNN_R_REALM: 'live' }, silentLogger)).rejects.toBeInstanceOf(StartupError);
  });

  it('refuses to start with live sign-up enabled in the sandbox realm', async () => {
    await expect(startServer({ JNN_R_ENABLED: 'true', JNN_R_LIVE_SIGNUP: 'true' }, silentLogger)).rejects.toBeInstanceOf(StartupError);
  });
});
