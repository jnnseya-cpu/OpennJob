import { describe, expect, it } from 'vitest';
import { searchJobs, validateJobSearchQueryV7, type JobSearchQuery, type PayBand, type PayFilter, type PublicJobRow } from '../src/job-search';
import fixture from './fixtures/jnn_job_search_vectors.json';

const fx = fixture as unknown as {
  search_centre_territory: string;
  jobs: Array<{
    job_ref: string; work_arrangement: PublicJobRow['workArrangement']; contract_type: PublicJobRow['contractType']; sector: string;
    distance_miles: number | null; pay: { unit: string; basis: string; currency: string; min_minor: number; max_minor: number } | null;
    status: PublicJobRow['status']; audience: PublicJobRow['audience']; territory: string; approved_base: boolean;
  }>;
  cases: Array<{ query: Record<string, unknown>; expected_ids: string[] }>;
};

const rows: PublicJobRow[] = fx.jobs.map((j) => ({
  jobRef: j.job_ref,
  workArrangement: j.work_arrangement,
  contractType: j.contract_type,
  sector: j.sector,
  distanceMiles: j.distance_miles,
  pay: j.pay ? ({ unit: j.pay.unit, basis: j.pay.basis, currency: j.pay.currency, minMinor: j.pay.min_minor, maxMinor: j.pay.max_minor } as PayBand) : null,
  status: j.status,
  audience: j.audience,
  territory: j.territory,
  approvedBase: j.approved_base,
}));

function toQuery(raw: Record<string, unknown>): JobSearchQuery {
  const q: JobSearchQuery = {};
  if (raw.work_arrangements) q.workArrangements = raw.work_arrangements as JobSearchQuery['workArrangements'];
  if (raw.contract_types) q.contractTypes = raw.contract_types as JobSearchQuery['contractTypes'];
  if (raw.sectors) q.sectors = raw.sectors as string[];
  if (raw.location_token) q.locationToken = raw.location_token as string;
  if (raw.radius_miles !== undefined) q.radiusMiles = raw.radius_miles as JobSearchQuery['radiusMiles'];
  if (raw.include_remote !== undefined) q.includeRemote = raw.include_remote as boolean;
  if (raw.pay) {
    const p = raw.pay as Record<string, unknown>;
    q.pay = { unit: p.unit, basis: p.basis, currency: p.currency, minMinor: p.min_minor, maxMinor: p.max_minor, includeUndisclosed: p.include_undisclosed } as PayFilter;
  }
  return q;
}

describe('V6/V7 deterministic job discovery (§19)', () => {
  it('reproduces every reference discovery case exactly', () => {
    for (const c of fx.cases) {
      const found = searchJobs(toQuery(c.query), rows, { searchCentreTerritory: fx.search_centre_territory });
      expect(found, JSON.stringify(c.query)).toEqual([...c.expected_ids].sort());
    }
  });

  it('never returns a closed or private job', () => {
    const all = searchJobs({}, rows, { searchCentreTerritory: fx.search_centre_territory });
    expect(all).not.toContain('G'); // CLOSED
    expect(all).not.toContain('H'); // PRIVATE
  });
});

describe('V7 query validation', () => {
  it('accepts a valid faceted query', () => {
    const q = validateJobSearchQueryV7({ keyword: 'engineer', work_arrangements: ['REMOTE', 'HYBRID'], contract_types: ['PERMANENT'], location_token: 'GB-leeds', radius_miles: 30, include_remote: true });
    expect(q.radiusMiles).toBe(30);
    expect(q.workArrangements).toEqual(['REMOTE', 'HYBRID']);
  });

  it('rejects the reference invalid queries', () => {
    expect(() => validateJobSearchQueryV7({ work_arrangements: ['UNKNOWN'] })).toThrow();
    expect(() => validateJobSearchQueryV7({ radius_miles: 30 })).toThrow(); // radius without location
    expect(() => validateJobSearchQueryV7({ location_token: 'town' })).toThrow(); // location without radius
    expect(() => validateJobSearchQueryV7({ keyword: 'x'.repeat(121) })).toThrow();
    expect(() => validateJobSearchQueryV7({ candidate_home_postcode: 'private' })).toThrow(); // unknown field
    expect(() => validateJobSearchQueryV7({ pay: { unit: 'DAY', basis: 'SALARY', currency: 'GBP', min_minor: 1, max_minor: 2, include_undisclosed: false } })).toThrow(); // salary must be annual
  });

  it('refuses undisclosed pay in a live public search (R-T106)', () => {
    expect(() => validateJobSearchQueryV7({ pay: { unit: 'ANNUAL', basis: 'SALARY', currency: 'GBP', min_minor: 1, max_minor: 2, include_undisclosed: true } })).toThrow();
  });
});
