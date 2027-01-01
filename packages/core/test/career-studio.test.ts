import { describe, expect, it } from 'vitest';
import { documentAlignment, vacancyIntelligence } from '../src';
import type { MatchResult } from '../src';

/** JH-09 document-alignment report. Restates the existing match, never an ATS simulator. */

const hit = (label: string, essential: boolean, matched: boolean, extra: Record<string, unknown> = {}) => ({
  criterion: { label, essential, keywords: [] },
  matched,
  ...extra,
});

const result = (over: Partial<MatchResult> = {}): MatchResult => ({
  score: 75,
  eligible: true,
  matchedWeight: 3,
  totalWeight: 4,
  hits: [
    hit('Registered nurse', true, true, { keyword: 'nurse', evidence: 'Registered nurse with five years (fictional).' }),
    hit('Safeguarding', true, false),
    hit('IT literate', false, true, { keyword: 'IT' }),
  ],
  unmetEssential: ['Safeguarding'],
  ...over,
});

describe('documentAlignment', () => {
  it('reports essential/desirable coverage, matched terms and missing requirements, keeping the score visible', () => {
    const r = documentAlignment(result());
    expect(r.schemaVersion).toBe('jh-alignment-v1');
    expect(r.overallScore).toBe(75);
    expect(r.essential).toEqual({ total: 2, covered: 1, coverage: 0.5 });
    expect(r.desirable).toEqual({ total: 1, covered: 1, coverage: 1 });
    expect(r.matchedTerms.map((t) => t.label)).toContain('Registered nurse');
    expect(r.missing).toContainEqual({ label: 'Safeguarding', essential: true });
  });

  it('flags honest uncertainty: thin advert, language-by-preference, missing credential', () => {
    const r = documentAlignment(result({
      thinEvidence: true,
      eligible: false,
      missingCredential: 'NMC registration',
      hits: [hit('Speaks French', true, true, { statedLanguage: 'French' })],
      unmetEssential: [],
    }));
    expect(r.uncertainty.some((u) => u.includes('very few requirements'))).toBe(true);
    expect(r.uncertainty.some((u) => u.includes('preferences'))).toBe(true);
    expect(r.uncertainty.some((u) => u.includes('NMC registration'))).toBe(true);
  });

  it('treats a job with no criteria as full coverage (no division by zero)', () => {
    const r = documentAlignment(result({ hits: [], unmetEssential: [], score: 0 }));
    expect(r.essential.coverage).toBe(1);
    expect(r.desirable.coverage).toBe(1);
    expect(r.matchedTerms).toEqual([]);
  });
});

describe('vacancyIntelligence', () => {
  const job = { employer: 'Example NHS Trust (fictional)', title: 'Staff Nurse', criteria: [{ label: 'Registered nurse', essential: true }, { label: 'Safeguarding', essential: true }, { label: 'IT literate', essential: false }] };

  it('maps requirements to evidenced/unknown, lists gaps, themes and recruiter questions', () => {
    const intel = vacancyIntelligence({ job, match: result(), snapshotText: 'A normal fictional advert for a ward nurse.' });
    expect(intel.schemaVersion).toBe('jh-vacancy-v1');
    expect(intel.requirements.find((r) => r.label === 'Registered nurse')?.evidence).toBe('evidenced');
    expect(intel.requirements.find((r) => r.label === 'Safeguarding')?.evidence).toBe('unknown');
    expect(intel.gapsToClarify).toContain('Safeguarding');
    expect(intel.interviewThemes.length).toBeGreaterThan(0);
    expect(intel.questionsForRecruiter.some((q) => q.includes('Safeguarding'))).toBe(true);
    expect(intel.integrityFlags).toEqual([]);
  });

  it('raises conservative integrity flags for fee/credential requests and a vague employer', () => {
    const intel = vacancyIntelligence({
      job: { ...job, employer: '' },
      match: result(),
      snapshotText: 'Pay a registration fee to apply. Send your bank details to apply up front.',
    });
    const codes = intel.integrityFlags.map((f) => f.code);
    expect(codes).toContain('fee-request');
    expect(codes).toContain('credential-request');
    expect(codes).toContain('vague-employer');
  });
});
