import { describe, expect, it } from 'vitest';
import { PRIORITY_MODEL_VERSION, qualifyOpportunity } from '../src';

/** JH-06 priority score. Deterministic arithmetic and routing; fictional inputs only. */

const base = {
  opportunityId: 'opp-1',
  jobRevisionHash: 'jrh-1',
  evidenceRevisionId: 'rev-1',
  originalMatch: { score: 80, eligible: true, unmetEssential: [] as string[] },
};

describe('qualifyOpportunity', () => {
  it('defaults the match component from the existing match score and records the model version', () => {
    const q = qualifyOpportunity(base);
    const match = q.components.find((c) => c.key === 'match');
    expect(match).toMatchObject({ state: 'assessed', value: 0.8, weight: 40 });
    expect(q.modelVersion).toBe(PRIORITY_MODEL_VERSION);
    // Only the match component is assessed: priority 80 but coverage 0.4 → review, not an auto target.
    expect(q.priorityScore).toBe(80);
    expect(q.coverage).toBeCloseTo(0.4, 5);
    expect(q.recommendation).toBe('review');
  });

  it('computes priority only from assessed components (unknown stays unknown)', () => {
    const q = qualifyOpportunity({
      ...base,
      originalMatch: { score: 70, eligible: true, unmetEssential: [] },
      components: {
        target_track: { state: 'assessed', value: 0.6, reason: 'Confirmed role family.' },
        geography: { state: 'assessed', value: 1, reason: 'Within confirmed travel area.' },
        // seniority/compensation/technical/freshness omitted → unknown
      },
    });
    // assessed = match40*0.7 + track15*0.6 + geo10*1 = 28 + 9 + 10 = 47 over weight 65
    expect(q.priorityScore).toBe(Math.round((100 * 47) / 65)); // 72
    expect(q.coverage).toBeCloseTo(0.65, 5);
    expect(q.recommendation).toBe('review'); // coverage below 0.75
  });

  it('recommends pursue when the score is high and coverage is sufficient', () => {
    const q = qualifyOpportunity({
      ...base,
      components: {
        target_track: { state: 'assessed', value: 1 },
        technical_evidence: { state: 'assessed', value: 1 },
        seniority: { state: 'assessed', value: 1 },
        geography: { state: 'assessed', value: 1 },
        compensation: { state: 'assessed', value: 0.8 },
        freshness: { state: 'assessed', value: 1 },
      },
    });
    expect(q.coverage).toBe(1);
    expect(q.priorityScore).toBeGreaterThanOrEqual(90);
    expect(q.recommendation).toBe('pursue');
  });

  it('gives strategic_review for a 70–79 score at adequate coverage', () => {
    const q = qualifyOpportunity({
      ...base,
      originalMatch: { score: 72, eligible: true, unmetEssential: [] },
      components: {
        target_track: { state: 'assessed', value: 0.7 },
        technical_evidence: { state: 'assessed', value: 0.7 },
        seniority: { state: 'assessed', value: 0.7 },
        geography: { state: 'assessed', value: 0.7 },
        compensation: { state: 'assessed', value: 0.7 },
        freshness: { state: 'assessed', value: 0.7 },
      },
    });
    expect(q.coverage).toBe(1);
    expect(q.priorityScore).toBeGreaterThanOrEqual(70);
    expect(q.priorityScore).toBeLessThan(80);
    expect(q.recommendation).toBe('strategic_review');
  });

  it('routes to needs_evidence when eligibility is unresolved, whatever the score', () => {
    const q = qualifyOpportunity({
      ...base,
      originalMatch: { score: 95, eligible: false, unmetEssential: ['NMC registration'] },
      components: { target_track: { state: 'assessed', value: 1 }, geography: { state: 'assessed', value: 1 } },
    });
    expect(q.recommendation).toBe('needs_evidence');
    expect(q.blockers.some((b) => b.code === 'eligibility')).toBe(true);
  });

  it('routes to blocked_by_preference on an explicit candidate hard-constraint contradiction', () => {
    const q = qualifyOpportunity({
      ...base,
      hardConstraintContradiction: { reason: 'You ruled out roles requiring relocation.', candidateAction: 'Reconsider to pursue this one.' },
    });
    expect(q.recommendation).toBe('blocked_by_preference');
    expect(q.blockers[0]?.code).toBe('hard_constraint');
  });

  it('clamps out-of-range fractions and returns a null score when nothing is assessable', () => {
    const clamped = qualifyOpportunity({ ...base, components: { match: { state: 'assessed', value: 5 } } });
    expect(clamped.components.find((c) => c.key === 'match')?.value).toBe(1);

    const nothing = qualifyOpportunity({ ...base, components: { match: { state: 'unknown' } } });
    expect(nothing.priorityScore).toBeNull();
    expect(nothing.coverage).toBe(0);
    expect(nothing.recommendation).toBe('review');
  });
});
