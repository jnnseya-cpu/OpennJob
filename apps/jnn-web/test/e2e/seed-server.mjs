// A tiny same-origin server for the candidate search UI: serves apps/jnn-web/public and
// answers the public v2 discovery endpoints by calling the REAL built DiscoveryService over an
// in-memory repository seeded with fictional projections. Used by the e2e spec and `npm run serve`.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../../..'); // repo root
const PUBLIC = path.resolve(HERE, '../../public');

const CENTRES = {
  'GB-leeds': { lat: 53.8008, lon: -1.5491 },
  'GB-bradford': { lat: 53.796, lon: -1.7594 },
  'GB-london': { lat: 51.5074, lon: -0.1278 },
};

const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json' };

function body(req) {
  return new Promise((res) => {
    let d = '';
    req.on('data', (c) => (d += c));
    req.on('end', () => res(d));
  });
}

export async function startSeedServer(port = 0) {
  const { InMemoryJnnRepository } = await import(path.join(ROOT, 'apps/jnn-api/dist/repository.js'));
  const { DiscoveryService } = await import(path.join(ROOT, 'apps/jnn-api/dist/discovery.service.js'));

  const repo = new InMemoryJnnRepository();
  const now = new Date('2026-12-15T09:00:00Z').toISOString();
  const geocode = { connected: true, resolve: async (t) => CENTRES[t] ?? null };
  const service = new DiscoveryService({ repo, geocode, clock: () => new Date(), newId: (p) => `${p}_x` });

  let n = 0;
  const seed = (o) => {
    n += 1;
    return repo.createPublicJobProjection({
      id: `proj_${n}`, product: 'JNN_R', tenantId: 't1', jobId: `job_${n}`, requisitionId: `req_${n}`,
      status: 'PUBLISHED', publishedAt: now, updatedAt: now, version: 2, ...o,
    });
  };

  await seed({ roleTitle: 'High-voltage grid engineer', summary: 'Transmission assets in West Yorkshire (fictional).', sector: 'energy', workArrangement: 'ONSITE', contractType: 'PERMANENT', publicAreaToken: 'GB-leeds', baseLat: 53.8008, baseLon: -1.5491, approvedBase: true, remoteTerritory: 'GB', territory: 'GB', pay: { unit: 'ANNUAL', basis: 'SALARY', currency: 'GBP', minMinor: 4800000, maxMinor: 6200000 } });
  await seed({ roleTitle: 'Payroll analyst', summary: 'Hybrid two days on-site (fictional).', sector: 'finance', workArrangement: 'HYBRID', contractType: 'PERMANENT', publicAreaToken: 'GB-leeds', baseLat: 53.8008, baseLon: -1.5491, approvedBase: true, remoteTerritory: 'GB', territory: 'GB', pay: { unit: 'ANNUAL', basis: 'SALARY', currency: 'GBP', minMinor: 3500000, maxMinor: 4200000 } });
  await seed({ roleTitle: 'Remote service-desk engineer', summary: 'Genuinely home-based (fictional).', sector: 'technology', workArrangement: 'REMOTE', contractType: 'PERMANENT', publicAreaToken: null, baseLat: null, baseLon: null, approvedBase: false, remoteTerritory: 'GB', territory: 'GB', pay: { unit: 'ANNUAL', basis: 'SALARY', currency: 'GBP', minMinor: 3000000, maxMinor: 3600000 } });
  await seed({ roleTitle: 'Warehouse operative', summary: 'Temporary assignment (fictional).', sector: 'logistics', workArrangement: 'ONSITE', contractType: 'TEMPORARY', publicAreaToken: 'GB-london', baseLat: 51.5074, baseLon: -0.1278, approvedBase: true, remoteTerritory: 'GB', territory: 'GB', pay: { unit: 'HOUR', basis: 'GROSS_WAGE', currency: 'GBP', minMinor: 1244, maxMinor: 1400 } });

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === 'POST' && (req.url === '/public/v2/jobs/search' || req.url === '/public/v2/job-facets')) {
        const q = JSON.parse((await body(req)) || '{}');
        const out = req.url.endsWith('job-facets') ? await service.facets(q) : await service.search(q);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(out));
        return;
      }
      const p = req.url === '/' ? '/index.html' : (req.url ?? '/').split('?')[0];
      const file = path.join(PUBLIC, path.normalize(p));
      if (!file.startsWith(PUBLIC)) { res.writeHead(403); res.end(); return; }
      const buf = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
      res.end(buf);
    } catch (e) {
      const code = e && e.code === 'ENOENT' ? 404 : (e && typeof e.getStatus === 'function' ? e.getStatus() : 500);
      const payload = e && typeof e.getResponse === 'function' ? e.getResponse() : { message: String(e && e.message) };
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    }
  });

  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const addr = server.address();
  const base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : port}`;
  return { base, close: () => new Promise((r) => server.close(() => r())) };
}

// Allow `node seed-server.mjs` for a manual look on a fixed port (no top-level await).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startSeedServer(4311).then(({ base }) => console.log(`candidate search demo on ${base}`));
}
