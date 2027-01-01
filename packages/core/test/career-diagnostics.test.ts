import { describe, expect, it } from 'vitest';
import { diagnoseCampaign, summariseOutcomeFeedback } from '../src';
import type { OutcomeEvent, OutcomeFeedbackRecord } from '../src';

/** JH-14 outcome diagnosis. Deterministic; no invented rejection reasons; small samples stay weak. */

const now = '2027-01-31T09:00:00.000Z';
const recent = (days: number) => new Date(new Date(now).getTime() - days * 86_400_000).toISOString();

describe('diagnoseCampaign', () => {
  it('builds rolling windows and flags a targeting hypothesis only with a big enough sample', () => {
    const events: OutcomeEvent[] = Array.from({ length: 6 }, (_, i) => ({ linkId: `l${i}`, route: 'platform', submittedAt: recent(3), milestones: [] }));
    const d = diagnoseCampaign(events, now);
    expect(d.schemaVersion).toBe('jh-diagnosis-v1');
    const overall = d.funnels.find((f) => f.windowDays === null);
    expect(overall?.applications).toBe(6);
    expect(overall?.screens).toBe(0);
    expect(d.hypotheses.some((h) => h.area === 'targeting' && h.confidence === 'medium')).toBe(true);
    expect(d.suggestedActions.length).toBeGreaterThan(0);
    expect(d.suggestedActions.length).toBeLessThanOrEqual(5);
  });

  it('downgrades hypotheses to low confidence on a small sample and never asserts rejection', () => {
    const events: OutcomeEvent[] = [{ linkId: 'l1', route: 'manual', submittedAt: recent(2), milestones: [] }];
    const d = diagnoseCampaign(events, now);
    expect(d.hypotheses.every((h) => h.confidence === 'low')).toBe(true);
    expect(d.sampleNote).toContain('Small sample');
  });

  it('counts screens and interviews within the 7-day window', () => {
    const events: OutcomeEvent[] = [
      { linkId: 'l1', route: 'platform', submittedAt: recent(2), milestones: [{ eventType: 'recruiter_screen', occurredAt: recent(1) }, { eventType: 'interview_scheduled', occurredAt: recent(20) }] },
    ];
    const d = diagnoseCampaign(events, now);
    const week = d.funnels.find((f) => f.windowDays === 7);
    expect(week?.screens).toBe(1);
    expect(week?.interviews).toBe(0); // the interview was 20 days ago
    const overall = d.funnels.find((f) => f.windowDays === null);
    expect(overall?.interviews).toBe(1);
  });
});

describe('summariseOutcomeFeedback (JH-T39)', () => {
  const rec = (p: OutcomeFeedbackRecord['provenance'], over: Partial<OutcomeFeedbackRecord> = {}): OutcomeFeedbackRecord => ({
    id: `f-${p}`, userId: 'u', linkId: 'l1', disposition: 'rejected', provenance: p, occurredAt: now, createdAt: now, ...over,
  });

  it('states a cause as fact only for explicit employer feedback', () => {
    const s = summariseOutcomeFeedback([rec('explicit_feedback', { feedbackText: 'Not enough NEC4 experience.' })]);
    expect(s.schemaVersion).toBe('jh-feedback-v1');
    expect(s.byProvenance.explicit_feedback).toBe(1);
    expect(s.lines[0]?.display).toContain('The employer said');
    expect(s.lines[0]?.quote).toBe('Not enough NEC4 experience.');
  });

  it('frames an observation as the candidate’s own and never as the employer’s words', () => {
    const s = summariseOutcomeFeedback([rec('candidate_observation', { feedbackText: 'They seemed to want a local candidate.' })]);
    expect(s.lines[0]?.display).toContain('your observation');
    expect(s.lines[0]?.display).not.toContain('The employer said');
  });

  it('marks an ai_hypothesis as unconfirmed and not a stated reason', () => {
    const s = summariseOutcomeFeedback([rec('ai_hypothesis', { feedbackText: 'Possibly the CV summary was too generic.' })]);
    expect(s.lines[0]?.display).toContain('unconfirmed');
    expect(s.lines[0]?.display).toContain('Not a stated reason');
  });

  it('never calls a no_response a rejection', () => {
    const s = summariseOutcomeFeedback([rec('unknown', { disposition: 'no_response' })]);
    expect(s.lines[0]?.display).toContain('No response yet');
    expect(s.lines[0]?.display.toLowerCase()).not.toContain('reject');
    expect(s.note).toContain('silence is never treated as a rejection');
  });
});
