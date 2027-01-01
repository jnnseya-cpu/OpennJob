import type { JnnDeps } from './deps';
import type { GeocodePort } from './ports';
import type { PublicJobProjection } from './discovery-types';

/**
 * Sandbox demo data for a deployed JNN-R instance (gated by JNN_R_DEMO, sandbox realm only).
 * Everything here is fictional (example.org, made-up roles) so the public search and the signed-in
 * candidate flows can be exercised on a server without any real employer, candidate or provider.
 * It is NEVER used in the live realm — the app refuses to start there (see startupProblems).
 */

export const DEMO_ACCOUNT = {
  email: 'demo-candidate@example.org',
  secret: 'jnn-sandbox-demo',
  subject: 'acct_demo_candidate',
  emailVerified: true,
};
export const DEMO_TENANT_ID = 'ten_demo';

const CENTRES: Record<string, { lat: number; lon: number }> = {
  'GB-leeds': { lat: 53.8008, lon: -1.5491 },
  'GB-bradford': { lat: 53.796, lon: -1.7594 },
  'GB-london': { lat: 51.5074, lon: -0.1278 },
};

/** A geocoder that resolves only the fictional demo areas; everything else is unknown. */
export const demoGeocode: GeocodePort = {
  connected: true,
  resolve: async (token: string) => CENTRES[token] ?? null,
};

function projection(now: string, n: number, o: Partial<PublicJobProjection> & Pick<PublicJobProjection, 'roleTitle' | 'summary' | 'sector' | 'workArrangement' | 'contractType' | 'pay' | 'territory' | 'remoteTerritory' | 'approvedBase'>): PublicJobProjection {
  return {
    id: `proj_demo_${n}`,
    product: 'JNN_R',
    tenantId: DEMO_TENANT_ID,
    jobId: `job_demo_${n}`,
    requisitionId: `req_demo_${n}`,
    publicAreaToken: null,
    baseLat: null,
    baseLon: null,
    status: 'PUBLISHED',
    publishedAt: now,
    updatedAt: now,
    version: 2,
    ...o,
  };
}

/** Seed one tenant and a handful of fictional, already-approved public projections. Idempotent-ish:
 *  safe to call once at start-up on a fresh in-memory repository. */
export async function seedDemo(deps: JnnDeps): Promise<void> {
  const now = deps.clock().toISOString();
  await deps.repo.createTenant({ id: DEMO_TENANT_ID, name: 'JNN Demo (fictional)', createdAt: now });

  const rows: PublicJobProjection[] = [
    projection(now, 1, {
      roleTitle: 'High-voltage grid engineer', summary: 'Maintain transmission assets across West Yorkshire (fictional).',
      sector: 'energy', workArrangement: 'ONSITE', contractType: 'PERMANENT',
      publicAreaToken: 'GB-leeds', baseLat: 53.8008, baseLon: -1.5491, approvedBase: true, remoteTerritory: 'GB', territory: 'GB',
      pay: { unit: 'ANNUAL', basis: 'SALARY', currency: 'GBP', minMinor: 4800000, maxMinor: 6200000 },
    }),
    projection(now, 2, {
      roleTitle: 'Ward administrator', summary: 'Support a busy clinical team; rota and records (fictional).',
      sector: 'health', workArrangement: 'ONSITE', contractType: 'FIXED_TERM',
      publicAreaToken: 'GB-bradford', baseLat: 53.796, baseLon: -1.7594, approvedBase: true, remoteTerritory: 'GB', territory: 'GB',
      pay: { unit: 'HOUR', basis: 'GROSS_WAGE', currency: 'GBP', minMinor: 1340, maxMinor: 1590 },
    }),
    projection(now, 3, {
      roleTitle: 'Payroll analyst', summary: 'Month-end payroll for a mixed workforce; hybrid two days on-site (fictional).',
      sector: 'finance', workArrangement: 'HYBRID', contractType: 'PERMANENT',
      publicAreaToken: 'GB-leeds', baseLat: 53.8008, baseLon: -1.5491, approvedBase: true, remoteTerritory: 'GB', territory: 'GB',
      pay: { unit: 'ANNUAL', basis: 'SALARY', currency: 'GBP', minMinor: 3500000, maxMinor: 4200000 },
    }),
    projection(now, 4, {
      roleTitle: 'Remote service-desk engineer', summary: 'First-line support for UK clients; genuinely home-based (fictional).',
      sector: 'technology', workArrangement: 'REMOTE', contractType: 'PERMANENT',
      approvedBase: false, remoteTerritory: 'GB', territory: 'GB',
      pay: { unit: 'ANNUAL', basis: 'SALARY', currency: 'GBP', minMinor: 3000000, maxMinor: 3600000 },
    }),
    projection(now, 5, {
      roleTitle: 'Warehouse operative', summary: 'Picking and packing on a temporary assignment (fictional).',
      sector: 'logistics', workArrangement: 'ONSITE', contractType: 'TEMPORARY',
      publicAreaToken: 'GB-london', baseLat: 51.5074, baseLon: -0.1278, approvedBase: true, remoteTerritory: 'GB', territory: 'GB',
      pay: { unit: 'HOUR', basis: 'GROSS_WAGE', currency: 'GBP', minMinor: 1244, maxMinor: 1400 },
    }),
  ];
  for (const row of rows) await deps.repo.createPublicJobProjection(row);
  deps.logger.info({ msg: 'demo seeded', tenant: DEMO_TENANT_ID, projections: rows.length, signIn: DEMO_ACCOUNT.email });
}
