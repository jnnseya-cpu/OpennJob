import type { Server } from 'node:http';
import { createApp } from './http';
import { createDefaultDeps, type JnnDeps } from './deps';
import { startupProblems } from './config';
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
  const deps = createDefaultDeps(env, { logger });
  const problems = startupProblems(deps.config);
  if (problems.length > 0) throw new StartupError(problems);

  const app = await createApp(deps, { trustProxy: env.JNN_R_TRUST_PROXY });
  const port = Number(env.PORT ?? env.JNN_R_PORT ?? '3100') || 3100;
  await app.listen(port);
  const server = app.getHttpServer() as Server;
  const address = server.address();
  const boundPort = typeof address === 'object' && address ? address.port : port;
  logger.info({ msg: 'started', port: boundPort, enabled: deps.config.enabled, realm: deps.config.realm });
  return { port: boundPort, deps, close: () => app.close() };
}
