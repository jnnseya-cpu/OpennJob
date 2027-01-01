import type { Server } from 'node:http';
import { createApp } from './http';
import { createDefaultDeps, type JnnDeps } from './deps';
import { readConfig, startupProblems } from './config';
import { sandboxSharedIdentity } from './identity';
import { DEMO_ACCOUNT, DEMO_STAFF_ACCOUNT, demoGeocode, seedDemo } from './demo-seed';
import type { Logger } from './logging';

export class StartupError extends Error {
  constructor(readonly problems: string[]) {
    super(`refusing to start: ${problems.join('; ')}`);
    this.name = 'StartupError';
  }
}

export interface RunningServer {
  port: number;
  deps: JnnDeps;
  close(): Promise<void>;
}

/**
 * Starts the JNN-R API. It refuses to start on any configuration that would present the
 * sandbox as a live product (see startupProblems). When disabled it still starts and serves
 * /health with enabled:false, so an operator can see the product is present but off.
 */
export async function startServer(env: NodeJS.ProcessEnv, logger: Logger): Promise<RunningServer> {
  // A deployed SANDBOX instance can be seeded with fictional demo data (JNN_R_DEMO=true) so the
  // public search and candidate flows are testable on a server. Never in the live realm — the
  // product refuses to start there, and startupProblems is still enforced below.
  const config = readConfig(env);
  const demo = config.enabled && config.realm === 'sandbox' && env.JNN_R_DEMO === 'true';
  const deps = createDefaultDeps(env, {
    logger,
    ...(demo ? { sharedIdentity: sandboxSharedIdentity([DEMO_ACCOUNT, DEMO_STAFF_ACCOUNT]), geocode: demoGeocode } : {}),
  });
  const problems = startupProblems(deps.config);
  if (problems.length > 0) throw new StartupError(problems);

  const app = await createApp(deps, { trustProxy: env.JNN_R_TRUST_PROXY });
  if (demo) await seedDemo(deps);
  const port = Number(env.PORT ?? env.JNN_R_PORT ?? '3100') || 3100;
  await app.listen(port);
  const server = app.getHttpServer() as Server;
  const address = server.address();
  const boundPort = typeof address === 'object' && address ? address.port : port;
  logger.info({ msg: 'started', port: boundPort, enabled: deps.config.enabled, realm: deps.config.realm });
  return { port: boundPort, deps, close: () => app.close() };
}
