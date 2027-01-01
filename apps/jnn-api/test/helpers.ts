import 'reflect-metadata';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { readConfig } from '../src/config';
import { createDefaultDeps, type JnnDeps } from '../src/deps';
import { createApp } from '../src/http';
import { TokenIssuer, generateSigningKey, sandboxSharedIdentity } from '../src/identity';
import { InMemoryJnnRepository } from '../src/repository';
import { silentLogger } from '../src/logging';
import type { IdPrefix } from '../src/ids';
import type { Invitation, Tenant } from '../src/types';
import { sha256 } from '../src/envelope';

export interface SeedAccount {
  email: string;
  secret: string;
  subject: string;
  emailVerified?: boolean;
}

export interface TestContext {
  app: NestExpressApplication;
  deps: JnnDeps;
  repo: InMemoryJnnRepository;
  now: () => Date;
  setNow: (d: Date) => void;
  /** Seed a tenant directly (operator action, modelled outside this slice). */
  addTenant: (name: string) => Promise<Tenant>;
  /** Seed a one-time staff/client invitation; returns the raw token the person would receive. */
  addInvitation: (tenantId: string, role: Invitation['role'], opts?: { expiresAt?: string }) => Promise<string>;
  close: () => Promise<void>;
}

/** Deterministic id factory so assertions can be stable. */
function counterIds(): (prefix: IdPrefix) => string {
  const counters = new Map<string, number>();
  return (prefix) => {
    const n = (counters.get(prefix) ?? 0) + 1;
    counters.set(prefix, n);
    return `${prefix}_${n}`;
  };
}

export async function makeTestApp(
  accounts: SeedAccount[] = [],
  configOverrides: Partial<ReturnType<typeof readConfig>> = {},
): Promise<TestContext> {
  let current = new Date('2027-01-01T09:00:00.000Z');
  const clock = (): Date => current;
  const repo = new InMemoryJnnRepository();
  const key = generateSigningKey();
  const config = { ...readConfig({}), enabled: true, realm: 'sandbox' as const, ...configOverrides };
  const deps = createDefaultDeps(
    {},
    {
      config,
      logger: silentLogger,
      clock,
      newId: counterIds(),
      repo,
      issuer: new TokenIssuer({ key, realm: config.realm, ttlSeconds: config.tokenTtlSeconds, now: () => clock().getTime() }),
      sharedIdentity: sandboxSharedIdentity(accounts.map((a) => ({ ...a, emailVerified: a.emailVerified ?? true }))),
    },
  );
  const app = await createApp(deps);
  await app.init();

  return {
    app,
    deps,
    repo,
    now: clock,
    setNow: (d) => {
      current = d;
    },
    addTenant: async (name) => {
      const tenant: Tenant = { id: deps.newId('ten'), name, createdAt: clock().toISOString() };
      await repo.createTenant(tenant);
      return tenant;
    },
    addInvitation: async (tenantId, role, opts) => {
      const token = `invite-${Math.random().toString(36).slice(2)}`;
      const invitation: Invitation = {
        id: deps.newId('inv'),
        tenantId,
        role,
        tokenHash: sha256(token),
        invitedEmailRef: sha256(`ref-${token}`),
        used: false,
        createdAt: clock().toISOString(),
        expiresAt: opts?.expiresAt ?? new Date(current.getTime() + 7 * 24 * 3600 * 1000).toISOString(),
      };
      await repo.createInvitation(invitation);
      return token;
    },
    close: () => app.close(),
  };
}
