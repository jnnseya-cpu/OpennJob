// Boots the REAL built JNN-R Nest app (identity + /api/v1/my/* + discovery) and serves the static
// candidate UI from the same origin via useStaticAssets, so the signed-in flows (sign-in, saved
// jobs, saved searches, alerts, unsubscribe) run end-to-end against the real services. Seeds one
// sandbox candidate account, a tenant and a live public projection. Fictional data only.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../../..');
const PUBLIC = path.resolve(HERE, '../../public');

export const SANDBOX = { email: 'candidate@example.org', secret: 'pw-candidate-01', subject: 'acct_candidate' };
export const TENANT_ID = 'ten_demo';

export async function startAccountServer(port = 0) {
  const { createSandboxDeps } = await import(path.join(ROOT, 'apps/jnn-api/dist/deps.js'));
  const { createApp } = await import(path.join(ROOT, 'apps/jnn-api/dist/http.js'));
  const { InMemoryJnnRepository } = await import(path.join(ROOT, 'apps/jnn-api/dist/repository.js'));
  const { silentLogger } = await import(path.join(ROOT, 'apps/jnn-api/dist/logging.js'));

  const repo = new InMemoryJnnRepository();
  const deps = createSandboxDeps([{ ...SANDBOX, emailVerified: true }], { repo, logger: silentLogger });

  const now = new Date('2026-12-15T09:00:00Z').toISOString();
  await repo.createTenant({ id: TENANT_ID, name: 'JNN Demo (fictional)', createdAt: now });
  await repo.createPublicJobProjection({
    id: 'proj_demo', product: 'JNN_R', tenantId: TENANT_ID, jobId: 'job_demo', requisitionId: 'req_demo',
    roleTitle: 'Payroll analyst', summary: 'Month-end payroll; hybrid two days on-site (fictional).',
    sector: 'finance', workArrangement: 'HYBRID', contractType: 'PERMANENT',
    publicAreaToken: 'GB-leeds', baseLat: 53.8008, baseLon: -1.5491, approvedBase: true, remoteTerritory: 'GB', territory: 'GB',
    pay: { unit: 'ANNUAL', basis: 'SALARY', currency: 'GBP', minMinor: 3500000, maxMinor: 4200000 },
    status: 'PUBLISHED', publishedAt: now, updatedAt: now, version: 2,
  });

  const app = await createApp(deps);
  // The API sets a strict JSON-API CSP (default-src 'none'); in production the static UI is served
  // by a static host/proxy, not behind that CSP. For this same-origin harness, drop the API's
  // content-security headers so the page's own stylesheet and scripts load.
  const inst = app.getHttpAdapter().getInstance();
  inst.use((_req, res, next) => {
    res.removeHeader('Content-Security-Policy');
    res.removeHeader('Cross-Origin-Resource-Policy');
    res.removeHeader('Cross-Origin-Embedder-Policy');
    next();
  });
  app.useStaticAssets(PUBLIC);
  await app.listen(port, '127.0.0.1');
  const url = await app.getUrl();
  // getUrl() can report 0.0.0.0; normalise to a loopback the browser can reach.
  const base = url.replace('0.0.0.0', '127.0.0.1').replace('[::1]', '127.0.0.1');
  return { base, close: () => app.close(), tenantId: TENANT_ID, account: SANDBOX };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startAccountServer(4312).then(({ base, tenantId, account }) =>
    console.log(`account demo on ${base} (sign in: ${account.email} / ${account.secret} / tenant ${tenantId})`),
  );
}
