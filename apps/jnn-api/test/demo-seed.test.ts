import { afterEach, describe, expect, it } from 'vitest';
import { startServer, StartupError } from '../src/server';
import { silentLogger } from '../src/logging';
import { DEMO_ACCOUNT, DEMO_TENANT_ID } from '../src/demo-seed';
import type { RunningServer } from '../src/server';

let running: RunningServer | undefined;
afterEach(async () => {
  if (running) await running.close();
  running = undefined;
});

const SANDBOX_DEMO = { JNN_R_ENABLED: 'true', JNN_R_REALM: 'sandbox', JNN_R_DEMO: 'true', PORT: '0' } as NodeJS.ProcessEnv;

describe('deployed sandbox demo seed (JNN_R_DEMO)', () => {
  it('seeds a tenant and fictional public projections that the search can return', async () => {
    running = await startServer(SANDBOX_DEMO, silentLogger);
    const projections = await running.deps.repo.listAllPublicProjections();
    expect(projections.length).toBe(5);
    expect(projections.every((p) => p.tenantId === DEMO_TENANT_ID && p.status === 'PUBLISHED')).toBe(true);
    // The demo sign-in account is available (sandbox shared issuer), so the candidate flow is testable.
    const shared = await running.deps.sharedIdentity.authenticate(DEMO_ACCOUNT.email, DEMO_ACCOUNT.secret);
    expect(shared && shared.emailVerified).toBeTruthy();
    // The demo geocoder resolves the fictional areas so radius search computes distance.
    expect(await running.deps.geocode.resolve('GB-leeds')).not.toBeNull();
  });

  it('seeds nothing when the demo flag is off, even in the sandbox realm', async () => {
    running = await startServer({ JNN_R_ENABLED: 'true', JNN_R_REALM: 'sandbox', PORT: '0' } as NodeJS.ProcessEnv, silentLogger);
    expect((await running.deps.repo.listAllPublicProjections()).length).toBe(0);
    // With no demo seed the shared issuer is NOT-CONNECTED (no real issuer yet).
    expect(running.deps.sharedIdentity.connected).toBe(false);
  });

  it('still refuses to start in the live realm (no verified shared issuer)', async () => {
    await expect(
      startServer({ JNN_R_ENABLED: 'true', JNN_R_REALM: 'live', JNN_R_DEMO: 'true', PORT: '0' } as NodeJS.ProcessEnv, silentLogger),
    ).rejects.toBeInstanceOf(StartupError);
  });
});
