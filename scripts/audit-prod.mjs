#!/usr/bin/env node
/**
 * Hard production-dependency audit gate for CI (.github/workflows/security.yml).
 *
 * Fails the build on any HIGH or CRITICAL advisory in a dependency that ships to production
 * (`npm audit --omit=dev`), except for a small, documented allowlist.
 *
 * Documented exception (owner decision OD-7 follow-up, 12 December 2026): `next` and `postcss`.
 *   The web app (apps/web) is a STATIC EXPORT — `next build` with `output: 'export'`. No Next.js
 *   server runs in production: no Image Optimizer, Server Actions, middleware, rewrites, SSR/RSC
 *   server or WebSocket upgrades. Every current Next.js high/critical advisory is against one of
 *   those server surfaces, none of which is shipped; `postcss` is a build-time CSS tool pulled in
 *   only by Next (npm ls postcss: next@14.2.35 -> postcss), and never runs in the browser. The only
 *   published fix for the Next advisories is a major upgrade to next@16, which is deferred.
 *   Revisit this allowlist whenever Next.js is upgraded (a bump also moves postcss).
 *
 * Every other production dependency is gated normally: a high/critical anywhere else fails the
 * build. This script never relaxes the gate for a package not named here.
 */
import { execSync } from 'node:child_process';

const ALLOW = new Set(['next', 'postcss']);
const BLOCKING = new Set(['high', 'critical']);

function auditJson() {
  try {
    // npm audit exits 0 here; when it finds anything it exits non-zero but still writes the JSON.
    return JSON.parse(execSync('npm audit --omit=dev --json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  } catch (err) {
    const out = (err.stdout ?? '').toString();
    if (!out) {
      console.error('Could not run npm audit:', (err.stderr ?? err.message ?? '').toString());
      process.exit(2);
    }
    return JSON.parse(out);
  }
}

const vulns = auditJson().vulnerabilities ?? {};
const rows = Object.entries(vulns).map(([key, v]) => ({ name: v.name ?? key, severity: v.severity }));
const blocking = rows.filter((r) => BLOCKING.has(r.severity) && !ALLOW.has(r.name));
const exempt = rows.filter((r) => BLOCKING.has(r.severity) && ALLOW.has(r.name));

for (const r of exempt) console.log(`ALLOWED (documented static-export build-time exception): ${r.name} [${r.severity}]`);

if (blocking.length > 0) {
  console.error('\nHigh/critical vulnerabilities in production dependencies (not on the documented allowlist):');
  for (const r of blocking) console.error(`  - ${r.name} [${r.severity}]`);
  console.error('\nFix them, or if one is genuinely not reachable in this deployment, add it to ALLOW in scripts/audit-prod.mjs with a written reason.');
  process.exit(1);
}

console.log('\nNo blocking high/critical vulnerabilities in production dependencies.');
