import { describe, expect, it } from 'vitest';
import { buildApplicationPack, safePackFileName, PACK_CANDIDATE_DECLARATIONS } from '../src';
import type { AlignmentReport } from '../src';

/** JH-09 / JH-T27. Deterministic, selectable text; path-safe name; never answers a declaration. */

const base = {
  opportunityId: 'user-a-opp1',
  title: 'Registered Nurse',
  employer: 'Example NHS Trust (fictional)',
  location: 'Birmingham',
  source: 'https://careers.example.org/nurse/1',
  cvText: 'Registered nurse with five years of experience.',
  generatedAt: '2027-01-01T09:00:00.000Z',
  revision: 'abc123',
};

describe('safePackFileName', () => {
  it('is path-safe and bounded', () => {
    const name = safePackFileName('Example / NHS Trust', 'Sénior Nurse (Band 6)', 'user-a-opp1');
    expect(name).toMatch(/^opennjob-application-[a-z0-9-]+$/);
    expect(name).not.toContain('/');
    expect(name).not.toContain(' ');
  });
  it('falls back to a generic stem when the words slug to nothing', () => {
    const name = safePackFileName('///', '!!!', 'opp-xyz12345');
    expect(name).toMatch(/^opennjob-application-application-[a-z0-9]+$/);
  });
});

describe('buildApplicationPack', () => {
  it('produces selectable text with the role, CV and the candidate-only declarations, and no statement note when absent', () => {
    const pack = buildApplicationPack(base);
    expect(pack.schemaVersion).toBe('jh-pack-v1');
    expect(pack.text).toContain('Registered Nurse');
    expect(pack.text).toContain('Example NHS Trust (fictional)');
    expect(pack.text).toContain('Registered nurse with five years');
    expect(pack.text).toContain('No statement prepared yet');
    for (const d of PACK_CANDIDATE_DECLARATIONS) expect(pack.text).toContain(d);
    expect(pack.text).toContain('OpennJob does not submit this form');
  });

  it('is deterministic: identical inputs give identical text', () => {
    expect(buildApplicationPack(base).text).toBe(buildApplicationPack(base).text);
  });

  it('includes the statement and the alignment section when supplied', () => {
    const alignment: AlignmentReport = {
      schemaVersion: 'jh-alignment-v1',
      overallScore: 88,
      essential: { total: 2, covered: 1, coverage: 0.5 },
      desirable: { total: 1, covered: 1, coverage: 1 },
      matchedTerms: [{ label: 'NMC registration', evidence: 'Registered nurse, NMC PIN held.' }],
      missing: [{ label: 'NEC4 administration', essential: true }],
      uncertainty: ['The advert gives little detail.'],
    };
    const pack = buildApplicationPack({ ...base, statement: 'I am a dedicated nurse.', alignment });
    expect(pack.text).toContain('I am a dedicated nurse.');
    expect(pack.text).toContain('Match score: 88%');
    expect(pack.text).toContain('NMC registration');
    expect(pack.text).toContain('NEC4 administration (essential)');
  });
});
