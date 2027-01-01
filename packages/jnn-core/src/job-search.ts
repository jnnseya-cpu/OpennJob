import { fail, int, object, onlyKeys, str } from './validate';

/**
 * V6/V7 candidate job discovery (§19). Public search is deterministic: it runs over an approved,
 * versioned public job projection — never the internal requisition/ATS, never an OpenNJob index,
 * never VERYX. A search radius is a personal discovery filter against a job's public work base; it
 * is NOT an eligibility or hiring decision (the 30-mile rule in §17 is verified separately, in a
 * restricted location case). Matching never uses a candidate's profile, prior applications, credits
 * or any protected trait.
 */

export const WORK_ARRANGEMENTS = ['ONSITE', 'HYBRID', 'REMOTE'] as const;
export type WorkArrangement = (typeof WORK_ARRANGEMENTS)[number];

export const SEARCH_CONTRACT_TYPES = ['PERMANENT', 'TEMPORARY', 'FIXED_TERM', 'TEMP_TO_PERM'] as const;
export type SearchContractType = (typeof SEARCH_CONTRACT_TYPES)[number];

export const PAY_UNITS = ['ANNUAL', 'HOUR', 'DAY', 'WEEK'] as const;
export type PayUnit = (typeof PAY_UNITS)[number];
export const PAY_BASES = ['SALARY', 'GROSS_WAGE', 'ASSIGNMENT_FUNDING'] as const;
export type PayBasis = (typeof PAY_BASES)[number];
export const RADIUS_MILES = [5, 10, 15, 20, 25, 30, 50, 100] as const;
export const SEARCH_SORTS = ['NEWEST', 'RELEVANCE', 'PAY', 'DISTANCE'] as const;

/** A public pay band on a projection (or a band sought in a query). Pence (minor units), GBP. */
export interface PayBand {
  unit: PayUnit;
  basis: PayBasis;
  currency: 'GBP';
  minMinor: number;
  maxMinor: number;
}

/** A query pay filter adds the explicit, required include_undisclosed flag. */
export interface PayFilter extends PayBand {
  includeUndisclosed: boolean;
}

export interface JobSearchQuery {
  keyword?: string;
  workArrangements?: WorkArrangement[];
  contractTypes?: SearchContractType[];
  sectors?: string[];
  locationToken?: string;
  radiusMiles?: (typeof RADIUS_MILES)[number];
  includeRemote?: boolean;
  pay?: PayFilter;
  sort?: (typeof SEARCH_SORTS)[number];
  cursor?: string;
}

/** The allowlisted public projection row a query matches against (no applicant or private data). */
export interface PublicJobRow {
  jobRef: string;
  workArrangement: WorkArrangement;
  contractType: SearchContractType;
  sector: string;
  /** Geodesic miles from the chosen public search centre to the job's public base; null if unknown/remote. */
  distanceMiles: number | null;
  pay: PayBand | null;
  status: 'PUBLISHED' | 'CLOSED' | 'PAUSED' | 'DRAFT';
  audience: 'PUBLIC' | 'PRIVATE' | 'INTERNAL';
  territory: string;
  /** A remote role has an approved organisational base the 30-mile rule can anchor to. */
  approvedBase: boolean;
}

export interface MatchContext {
  /** The territory of the chosen search centre, used for remote roles with no approved base. */
  searchCentreTerritory: string;
}

/**
 * Deterministic match of one public job against a query. Mirrors the shared pack's reference
 * semantics exactly: OR within a facet group, AND across groups; an unselected group is
 * unconstrained. Closed/private jobs never match. Pay overlap is inclusive and only within the
 * same currency+unit+basis; a job with no published pay matches a pay filter only when the filter
 * explicitly includes undisclosed pay.
 */
export function matchesJob(query: JobSearchQuery, job: PublicJobRow, ctx: MatchContext): boolean {
  if (job.status !== 'PUBLISHED' || job.audience !== 'PUBLIC') return false;

  if (query.workArrangements && query.workArrangements.length > 0 && !query.workArrangements.includes(job.workArrangement)) return false;
  if (query.contractTypes && query.contractTypes.length > 0 && !query.contractTypes.includes(job.contractType)) return false;
  if (query.sectors && query.sectors.length > 0 && !query.sectors.includes(job.sector)) return false;

  if (query.radiusMiles !== undefined) {
    if (job.workArrangement === 'REMOTE') {
      // A remote role only enters a geographically limited result if the candidate explicitly asked
      // for it — by selecting REMOTE in the arrangement facet, or ticking "include remote".
      const remoteAsked = query.includeRemote === true || (query.workArrangements ?? []).includes('REMOTE');
      if (!remoteAsked) return false;
      if (!job.approvedBase) {
        // No approved base: geography is by territory (not a fabricated distance).
        if (job.territory !== ctx.searchCentreTerritory) return false;
      } else if (job.distanceMiles === null || job.distanceMiles > query.radiusMiles) {
        return false;
      }
    } else if (job.distanceMiles === null || job.distanceMiles > query.radiusMiles) {
      return false;
    }
  }

  if (query.pay) {
    const a = query.pay;
    if (a.minMinor > a.maxMinor) fail('pay', 'min must not exceed max');
    const b = job.pay;
    if (b === null) return a.includeUndisclosed;
    if (a.currency !== b.currency || a.unit !== b.unit || a.basis !== b.basis) return false;
    // Inclusive overlap only within the same currency+unit+basis.
    if (a.maxMinor < b.minMinor || a.minMinor > b.maxMinor) return false;
  }

  return true;
}

/** Match + stable sort by job ref, returning the matched refs (the deterministic discovery result). */
export function searchJobs(query: JobSearchQuery, jobs: readonly PublicJobRow[], ctx: MatchContext): string[] {
  return jobs.filter((j) => matchesJob(query, j, ctx)).map((j) => j.jobRef).sort();
}

const isArr = (v: unknown): v is unknown[] => Array.isArray(v);

/**
 * Validate a V7 public search query. Stricter than the matcher: undisclosed pay is refused for a
 * live public search (R-T106), a radius needs a location and vice versa, and every facet value must
 * be a canonical approved enum. Unknown fields are rejected.
 */
export function validateJobSearchQueryV7(input: unknown): JobSearchQuery {
  const o = object(input, 'query');
  onlyKeys(o, ['keyword', 'work_arrangements', 'contract_types', 'sectors', 'location_token', 'radius_miles', 'include_remote', 'pay', 'sort', 'cursor'], 'query');
  const q: JobSearchQuery = {};

  if ('keyword' in o) q.keyword = str(o.keyword, 'query.keyword', { min: 0, max: 120 });

  if ('work_arrangements' in o) {
    const a = o.work_arrangements;
    if (!isArr(a) || a.length > 3) fail('query.work_arrangements', 'must be an array of at most 3 modes');
    q.workArrangements = a.map((v, i) => {
      if (!WORK_ARRANGEMENTS.includes(v as WorkArrangement)) fail(`query.work_arrangements[${i}]`, 'is not an approved work arrangement');
      return v as WorkArrangement;
    });
    if (new Set(q.workArrangements).size !== q.workArrangements.length) fail('query.work_arrangements', 'must not repeat a value');
  }

  if ('contract_types' in o) {
    const a = o.contract_types;
    if (!isArr(a) || a.length > 4) fail('query.contract_types', 'must be an array of at most 4 types');
    q.contractTypes = a.map((v, i) => {
      if (!SEARCH_CONTRACT_TYPES.includes(v as SearchContractType)) fail(`query.contract_types[${i}]`, 'is not an approved contract type');
      return v as SearchContractType;
    });
  }

  if ('sectors' in o) {
    const a = o.sectors;
    if (!isArr(a) || a.length > 12) fail('query.sectors', 'must be an array of at most 12 sectors');
    q.sectors = a.map((v, i) => str(v, `query.sectors[${i}]`, { max: 80, pattern: /^[A-Za-z0-9_-]{1,80}$/ }));
  }

  const hasLoc = 'location_token' in o;
  const hasRadius = 'radius_miles' in o;
  if (hasLoc !== hasRadius) fail('query', 'location_token and radius_miles must be given together');
  if (hasLoc) q.locationToken = str(o.location_token, 'query.location_token', { max: 80, pattern: /^[A-Za-z0-9_-]{1,80}$/ });
  if (hasRadius) {
    const r = o.radius_miles;
    if (!RADIUS_MILES.includes(r as (typeof RADIUS_MILES)[number])) fail('query.radius_miles', 'is not an approved browse radius');
    q.radiusMiles = r as (typeof RADIUS_MILES)[number];
  }

  if ('include_remote' in o) {
    if (typeof o.include_remote !== 'boolean') fail('query.include_remote', 'must be a boolean');
    q.includeRemote = o.include_remote;
  }

  if ('pay' in o) {
    const p = object(o.pay, 'query.pay');
    onlyKeys(p, ['unit', 'basis', 'currency', 'min_minor', 'max_minor', 'include_undisclosed'], 'query.pay');
    requirePayKeys(p);
    if (p.currency !== 'GBP') fail('query.pay.currency', 'must be GBP');
    const unit = p.unit as PayUnit;
    const basis = p.basis as PayBasis;
    if (!PAY_UNITS.includes(unit)) fail('query.pay.unit', 'is not an approved unit');
    if (!PAY_BASES.includes(basis)) fail('query.pay.basis', 'is not an approved basis');
    if (basis === 'SALARY' && unit !== 'ANNUAL') fail('query.pay.unit', 'a salary must be annual');
    if (o.pay && typeof o.pay === 'object' && (o.pay as Record<string, unknown>).include_undisclosed !== false) {
      fail('query.pay.include_undisclosed', 'a live public search must not include undisclosed pay');
    }
    const minMinor = int(p.min_minor, 'query.pay.min_minor', { min: 0 });
    const maxMinor = int(p.max_minor, 'query.pay.max_minor', { min: 0 });
    if (minMinor > maxMinor) fail('query.pay', 'min must not exceed max');
    q.pay = { unit, basis, currency: 'GBP', minMinor, maxMinor, includeUndisclosed: false };
  }

  if ('sort' in o) {
    if (!SEARCH_SORTS.includes(o.sort as (typeof SEARCH_SORTS)[number])) fail('query.sort', 'is not an approved sort');
    q.sort = o.sort as (typeof SEARCH_SORTS)[number];
  }
  if ('cursor' in o) q.cursor = str(o.cursor, 'query.cursor', { max: 256 });

  return q;
}

function requirePayKeys(p: Record<string, unknown>): void {
  for (const k of ['unit', 'basis', 'currency', 'min_minor', 'max_minor']) if (!(k in p)) fail(`query.pay.${k}`, 'is required');
}
