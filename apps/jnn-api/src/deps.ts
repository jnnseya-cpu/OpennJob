import { readConfig, type JnnConfig } from './config';
import { defaultNewId, type NewId } from './ids';
import { consoleJsonLogger, type Logger } from './logging';
import { InMemoryJnnRepository, type JnnRepository } from './repository';
import {
  TokenIssuer,
  generateSigningKey,
  notConnectedSharedIdentity,
  sandboxSharedIdentity,
  type SharedIdentityPort,
} from './identity';
import { firstPartyOnlyJobBoard, manualEmployerHandoff, notConnectedComms, notConnectedGeocode, type CommsPort, type EmployerHandoffPort, type GeocodePort, type JobBoardPort } from './ports';

/**
 * Everything the JNN-R app depends on, injected so tests can swap in fakes (the same pattern
 * as OpennJob's OpennJobDeps). Time comes from `clock`, ids from `newId`.
 */
export interface JnnDeps {
  config: JnnConfig;
  logger: Logger;
  clock: () => Date;
  newId: NewId;
  repo: JnnRepository;
  issuer: TokenIssuer;
  sharedIdentity: SharedIdentityPort;
  jobBoard: JobBoardPort;
  employerHandoff: EmployerHandoffPort;
  comms: CommsPort;
  geocode: GeocodePort;
}

/**
 * Default dependencies for the sandbox process. The shared identity issuer is NOT-CONNECTED
 * unless a seed is provided (sandbox demo accounts), because there is no real shared issuer yet.
 */
export function createDefaultDeps(env: NodeJS.ProcessEnv, overrides: Partial<JnnDeps> = {}): JnnDeps {
  const config = overrides.config ?? readConfig(env);
  const logger = overrides.logger ?? consoleJsonLogger;
  const clock = overrides.clock ?? (() => new Date());
  const key = generateSigningKey();
  const issuer =
    overrides.issuer ?? new TokenIssuer({ key, realm: config.realm, ttlSeconds: config.tokenTtlSeconds, now: () => clock().getTime() });
  return {
    config,
    logger,
    clock,
    newId: overrides.newId ?? defaultNewId,
    repo: overrides.repo ?? new InMemoryJnnRepository(),
    issuer,
    sharedIdentity: overrides.sharedIdentity ?? notConnectedSharedIdentity,
    jobBoard: overrides.jobBoard ?? firstPartyOnlyJobBoard,
    employerHandoff: overrides.employerHandoff ?? manualEmployerHandoff,
    comms: overrides.comms ?? notConnectedComms,
    geocode: overrides.geocode ?? notConnectedGeocode,
  };
}

/** Convenience for tests and sandbox demos: deps with the product enabled and seeded accounts. */
export function createSandboxDeps(
  seed: { email: string; secret: string; subject: string; emailVerified: boolean }[] = [],
  overrides: Partial<JnnDeps> = {},
): JnnDeps {
  const base = createDefaultDeps(
    {},
    {
      config: { ...readConfig({}), enabled: true, realm: 'sandbox' },
      sharedIdentity: sandboxSharedIdentity(seed),
      ...overrides,
    },
  );
  return base;
}
