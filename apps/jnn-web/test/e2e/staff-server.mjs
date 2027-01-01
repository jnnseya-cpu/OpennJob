// Boots the REAL built JNN-R Nest app with the sandbox demo seed (tenant, public projections, a
// staff operations_lead membership, and a verified client + approved mandate) and serves the static
// staff console from the same origin, so the whole publish pipeline runs end-to-end against the real
// services. Fictional data only.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../../..');
const PUBLIC = path.resolve(HERE, '../../public');

export async function startStaffServer(port = 0) {
  const { createSandboxDeps } = await import(path.join(ROOT, 'apps/jnn-api/dist/deps.js'));
  const { createApp } = await import(path.join(ROOT, 'apps/jnn-api/dist/http.js'));
  const { InMemoryJnnRepository } = await import(path.join(ROOT, 'apps/jnn-api/dist/repository.js'));
  const { silentLogger } = await import(path.join(ROOT, 'apps/jnn-api/dist/logging.js'));
  const { seedDemo, demoGeocode, DEMO_ACCOUNT, DEMO_STAFF_ACCOUNT } = await import(path.join(ROOT, 'apps/jnn-api/dist/demo-seed.js'));
  const totp = await import(path.join(ROOT, 'apps/jnn-api/dist/totp.js'));

  const repo = new InMemoryJnnRepository();
  const deps = createSandboxDeps([DEMO_ACCOUNT, DEMO_STAFF_ACCOUNT], { repo, logger: silentLogger, geocode: demoGeocode });
  await seedDemo(deps);

  const app = await createApp(deps);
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
  const base = url.replace('0.0.0.0', '127.0.0.1').replace('[::1]', '127.0.0.1');
  return { base, close: () => app.close(), staff: DEMO_STAFF_ACCOUNT, totpCodeAt: totp.totpCodeAt };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startStaffServer(4313).then(({ base, staff }) =>
    console.log(`staff console on ${base}/staff.html (sign in: ${staff.email} / ${staff.secret})`),
  );
}
