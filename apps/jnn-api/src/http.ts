import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import type { JnnDeps } from './deps';
import { nestLogger, requestLogger } from './logging';

function originAllowed(origin: string | undefined, corsOrigins: string[]): boolean {
  if (!origin) return true; // non-browser caller (server-to-server, curl)
  return corsOrigins.includes(origin.replace(/\/+$/, ''));
}

/**
 * Builds the JNN-R HTTP application exactly as the sandbox process runs it: security headers,
 * a scoped CORS allow-list, a small JSON body limit, the request log and the safe error filter.
 * Tests use this same function, so what they exercise is what runs.
 */
export async function createApp(deps: JnnDeps, options: { trustProxy?: string } = {}): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(deps), { logger: nestLogger(deps.logger), bodyParser: false });

  if (options.trustProxy) {
    const tp = options.trustProxy.trim();
    app.set('trust proxy', /^\d+$/.test(tp) ? Number(tp) : /^(true|false)$/i.test(tp) ? tp.toLowerCase() === 'true' : tp);
  }
  app.disable('x-powered-by');

  app.use(requestLogger(deps.logger, randomUUID));
  app.use(
    helmet({
      contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      crossOriginResourcePolicy: { policy: 'same-site' },
      referrerPolicy: { policy: 'no-referrer' },
    }),
  );
  app.enableCors({
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => callback(null, originAllowed(origin, deps.config.corsOrigins)),
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'If-Match'],
    methods: ['GET', 'PUT', 'POST', 'DELETE', 'PATCH'],
    maxAge: 600,
  });
  app.useBodyParser('json', { limit: deps.config.bodyLimit });
  // Responses may carry personal data: never let a shared cache keep one.
  app.use((_req: unknown, res: { setHeader(name: string, value: string): void }, next: () => void) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  return app;
}
