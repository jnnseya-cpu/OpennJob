/**
 * OpennJob campaign — pure campaign logic (no framework, no I/O). Deterministic helpers for
 * opportunity canonicalisation, duplicate detection and freshness (JH-04/05), kept here so both
 * repository implementations and the tests share one source of truth. Cryptographic content
 * hashing (CV revisions) is done in the API layer with node:crypto; this module stays
 * browser-safe and uses only a small non-cryptographic fingerprint for dedupe.
 */

import type { OpportunityFreshness, OpportunitySourceType } from './career-types';

/** Lower-case, strip punctuation, collapse whitespace — for building stable comparison keys. */
export function normaliseForKey(value: string | undefined | null): string {
  return (value ?? '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** FNV-1a 32-bit hash as 8 hex chars. Deterministic, fast, NOT cryptographic — fingerprints only. */
export function fingerprint(value: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

const TRACKING_PARAMS = /^(utm_|gh_|gclid|fbclid|mc_|ref|source|src|trk|recruiter)/i;

/**
 * Normalise an apply/advert URL for comparison: lower-case host, drop the fragment, strip known
 * tracking query parameters, remove a trailing slash. Returns the input trimmed if it is not a
 * parseable absolute http(s) URL (we never throw here).
 */
export function normaliseUrl(raw: string | undefined | null): string {
  const value = (raw ?? '').trim();
  if (!value) return '';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return value;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return value;
  url.hash = '';
  url.host = url.host.toLowerCase();
  url.pathname = url.pathname.replace(/\/+$/, '');
  const kept = [...url.searchParams.entries()].filter(([k]) => !TRACKING_PARAMS.test(k));
  url.search = '';
  for (const [k, v] of kept.sort((a, b) => a[0].localeCompare(b[0]))) url.searchParams.append(k, v);
  let out = url.toString();
  if (out.endsWith('/')) out = out.slice(0, -1);
  return out;
}

export interface CanonicalKeyInput {
  jobId?: string | null;
  sourceRef?: string | null;
  employer?: string | null;
  title?: string | null;
  location?: string | null;
  /** The requisition/reference id when the source exposes one. Strongest signal after jobId. */
  requisitionId?: string | null;
  /** Full advert text; folded into the fingerprint as a last resort. */
  description?: string | null;
}

/**
 * A conservative canonical key for a candidate's captured opportunity, in priority order
 * (spec JH-05):
 *   1. a resolved canonical job id;
 *   2. a verified employer requisition id;
 *   3. a normalised apply/advert URL;
 *   4. a fingerprint of normalised employer + title + location (+ a short description hash).
 * Records that only match at the fingerprint level are *possible* duplicates, not auto-merged.
 */
export function canonicalOpportunityKey(input: CanonicalKeyInput): string {
  if (input.jobId) return `job:${input.jobId}`;
  const employer = normaliseForKey(input.employer);
  if (input.requisitionId && employer) return `req:${employer}:${normaliseForKey(input.requisitionId)}`;
  const url = normaliseUrl(input.sourceRef);
  if (url) return `url:${url}`;
  const title = normaliseForKey(input.title);
  const location = normaliseForKey(input.location);
  const descFp = input.description ? fingerprint(normaliseForKey(input.description)) : '0';
  return `fp:${employer}|${title}|${location}|${descFp}`;
}

/**
 * Whether two opportunities are the same vacancy. Exact when canonical keys match. Otherwise a
 * *possible* duplicate (same employer + title + location) that must not be silently merged when an
 * agency/requisition difference is present — the candidate decides.
 */
export function duplicateRelation(
  a: Pick<CanonicalKeyInput, 'employer' | 'title' | 'location' | 'requisitionId'> & { canonicalKey: string; agency?: string | null },
  b: Pick<CanonicalKeyInput, 'employer' | 'title' | 'location' | 'requisitionId'> & { canonicalKey: string; agency?: string | null },
): 'same' | 'possible' | 'distinct' {
  if (a.canonicalKey && a.canonicalKey === b.canonicalKey) return 'same';
  const sameCore =
    normaliseForKey(a.employer) === normaliseForKey(b.employer) &&
    normaliseForKey(a.title) === normaliseForKey(b.title) &&
    normaliseForKey(a.location) === normaliseForKey(b.location) &&
    normaliseForKey(a.employer) !== '';
  if (!sameCore) return 'distinct';
  // Same core facts but a differing agency or requisition means keep them separate as "possible".
  return 'possible';
}

export interface FreshnessInput {
  sourceType: OpportunitySourceType;
  postedAt?: string | null;
  closingAt?: string | null;
  lastVerifiedAt?: string | null;
  now: Date;
  /** An explicit, evidence-backed state overrides derivation (candidate report or verified closure). */
  explicit?: Extract<OpportunityFreshness, 'expired' | 'closed' | 'unavailable' | 'source_blocked'>;
  /** How many days since last verification before a live record is treated as stale. Default 14. */
  staleAfterDays?: number;
}

/**
 * Derive a freshness status. A failed source request NEVER implies a job is closed (that needs an
 * explicit state or a real closing date). Ingestion date alone never counts as "fresh" when the
 * posted date is unknown (spec JH-05).
 */
export function deriveFreshness(input: FreshnessInput): OpportunityFreshness {
  if (input.sourceType === 'manual_lead') return 'signal_only';
  if (input.explicit) return input.explicit;
  const now = input.now.getTime();
  const closing = input.closingAt ? Date.parse(input.closingAt) : NaN;
  if (Number.isFinite(closing) && closing < now) return 'expired';
  const staleMs = (input.staleAfterDays ?? 14) * 24 * 60 * 60 * 1000;
  const verified = input.lastVerifiedAt ? Date.parse(input.lastVerifiedAt) : NaN;
  if (Number.isFinite(verified)) {
    return now - verified <= staleMs ? 'verified_live' : 'stale_unverified';
  }
  return 'first_seen';
}
