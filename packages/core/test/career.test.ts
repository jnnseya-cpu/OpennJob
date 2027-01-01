import { describe, expect, it } from 'vitest';
import { canonicalOpportunityKey, deriveFreshness, duplicateRelation, fingerprint, normaliseForKey, normaliseUrl } from '../src/career';

describe('normaliseForKey', () => {
  it('lower-cases, strips punctuation and collapses whitespace', () => {
    expect(normaliseForKey('  Senior  Engineer (M/F) — London! ')).toBe('senior engineer m f london');
    expect(normaliseForKey(undefined)).toBe('');
  });
});

describe('normaliseUrl', () => {
  it('drops tracking params, fragment and trailing slash; lower-cases host', () => {
    expect(normaliseUrl('https://Jobs.Example.org/role/42/?utm_source=x&keep=1#apply')).toBe('https://jobs.example.org/role/42?keep=1');
  });
  it('returns non-URL input unchanged', () => {
    expect(normaliseUrl('not a url')).toBe('not a url');
    expect(normaliseUrl('')).toBe('');
  });
  it('leaves non-http schemes alone', () => {
    expect(normaliseUrl('mailto:jobs@example.org')).toBe('mailto:jobs@example.org');
  });
});

describe('canonicalOpportunityKey (priority order)', () => {
  it('prefers a resolved job id', () => {
    expect(canonicalOpportunityKey({ jobId: 'job_1', employer: 'Acme', title: 'Engineer' })).toBe('job:job_1');
  });
  it('then a verified requisition id with employer', () => {
    expect(canonicalOpportunityKey({ employer: 'Acme Ltd', requisitionId: 'REQ-9', title: 'Engineer' })).toBe('req:acme ltd:req 9');
  });
  it('then a normalised URL', () => {
    expect(canonicalOpportunityKey({ sourceRef: 'https://acme.example/jobs/9?utm_source=x', employer: 'Acme' })).toBe('url:https://acme.example/jobs/9');
  });
  it('falls back to a fingerprint of employer/title/location/description', () => {
    const a = canonicalOpportunityKey({ employer: 'Acme', title: 'Engineer', location: 'Leeds', description: 'Build things' });
    const b = canonicalOpportunityKey({ employer: 'ACME', title: 'engineer', location: 'leeds', description: 'Build things' });
    expect(a).toBe(b); // normalisation makes these the same vacancy
    expect(a.startsWith('fp:')).toBe(true);
  });
});

describe('duplicateRelation', () => {
  const base = { canonicalKey: 'fp:acme|engineer|leeds|abc', employer: 'Acme', title: 'Engineer', location: 'Leeds' };
  it('is "same" when canonical keys match', () => {
    expect(duplicateRelation({ ...base }, { ...base })).toBe('same');
  });
  it('is "possible" (not merged) when core facts match but keys differ (e.g. agency vs direct)', () => {
    const viaAgency = { canonicalKey: 'url:https://agency.example/123', employer: 'Acme', title: 'Engineer', location: 'Leeds', agency: 'Hays' };
    const direct = { canonicalKey: 'url:https://acme.example/9', employer: 'Acme', title: 'Engineer', location: 'Leeds' };
    expect(duplicateRelation(viaAgency, direct)).toBe('possible');
  });
  it('is "distinct" when employers or titles differ', () => {
    expect(duplicateRelation(base, { ...base, canonicalKey: 'x', title: 'Manager' })).toBe('distinct');
  });
});

describe('deriveFreshness', () => {
  const now = new Date('2027-01-15T00:00:00.000Z');
  it('marks a manual lead signal_only', () => {
    expect(deriveFreshness({ sourceType: 'manual_lead', now })).toBe('signal_only');
  });
  it('honours an explicit evidence-backed state', () => {
    expect(deriveFreshness({ sourceType: 'link', now, explicit: 'closed' })).toBe('closed');
    expect(deriveFreshness({ sourceType: 'link', now, explicit: 'source_blocked' })).toBe('source_blocked');
  });
  it('expires when the closing date has passed', () => {
    expect(deriveFreshness({ sourceType: 'link', now, closingAt: '2027-01-10T00:00:00.000Z' })).toBe('expired');
  });
  it('is verified_live when recently verified, stale after the window', () => {
    expect(deriveFreshness({ sourceType: 'link', now, lastVerifiedAt: '2027-01-10T00:00:00.000Z' })).toBe('verified_live');
    expect(deriveFreshness({ sourceType: 'link', now, lastVerifiedAt: '2026-12-01T00:00:00.000Z' })).toBe('stale_unverified');
  });
  it('is first_seen when never verified and no closing date (ingestion date is not freshness)', () => {
    expect(deriveFreshness({ sourceType: 'paste', now })).toBe('first_seen');
  });
  it('a source failure never implies closed (only explicit/closing does)', () => {
    expect(deriveFreshness({ sourceType: 'link', now })).toBe('first_seen');
  });
});

describe('fingerprint', () => {
  it('is deterministic and 8 hex chars', () => {
    expect(fingerprint('hello')).toBe(fingerprint('hello'));
    expect(fingerprint('hello')).toMatch(/^[0-9a-f]{8}$/);
    expect(fingerprint('hello')).not.toBe(fingerprint('world'));
  });
});
