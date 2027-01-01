import { describe, expect, it } from 'vitest';
import { buildPositioning } from '../src';

/** JH-03 positioning. Deterministic, candidate-confirmed; fictional data only. */

describe('buildPositioning', () => {
  it('uses explicit candidate titles as the confirmed primary track', () => {
    const map = buildPositioning({
      profile: { cvText: 'Registered nurse (fictional).', city: 'Leeds', preferences: { searchTitles: ['staff nurse'], industries: ['health'], countries: ['GB'], cities: ['Leeds'] } },
    });
    const primary = map.tracks.find((t) => t.kind === 'primary');
    expect(primary?.confirmed).toBe(true);
    expect(primary?.titleFamilies).toEqual(['staff nurse']);
    expect(map.source).toBe('candidate_titles');
    expect(primary?.sectorPack).toBe('health');
    expect(primary?.geography[0]).toMatchObject({ where: 'Leeds', country: 'GB' });
  });

  it('falls back to CV-inferred titles, marked unconfirmed', () => {
    const map = buildPositioning({ profile: { cvText: 'Experienced project manager and site engineer.\nDelivered schemes.', city: 'London', preferences: {} } });
    const primary = map.tracks.find((t) => t.kind === 'primary');
    expect(map.source).toBe('cv_inferred');
    expect(primary?.confirmed).toBe(false);
    expect(primary?.titleFamilies.length).toBeGreaterThan(0);
  });

  it('adds adjacent/contract/stretch tracks only from confirmed claims, with gap questions on stretch', () => {
    const map = buildPositioning({
      profile: { cvText: 'Project coordinator (fictional).', city: 'Leeds', preferences: { searchTitles: ['project coordinator'] } },
      claims: [
        { claimId: 'c1', kind: 'adjacent', titleFamilies: ['delivery coordinator'] },
        { claimId: 'c2', kind: 'stretch', titleFamilies: ['project manager'] },
      ],
    });
    expect(map.tracks.map((t) => t.kind)).toEqual(['primary', 'adjacent', 'stretch']);
    const stretch = map.tracks.find((t) => t.kind === 'stretch');
    expect(stretch?.gapQuestions.length).toBeGreaterThan(0);
    expect(stretch?.evidenceClaimIds).toEqual(['c2']);
  });

  it('carries exclusions through and handles an empty profile safely', () => {
    const map = buildPositioning({ profile: undefined, exclusions: ['No night shifts'] });
    expect(map.tracks).toEqual([]);
    expect(map.exclusions).toEqual(['No night shifts']);
    expect(map.summary).toContain('Add your CV');
  });
});
