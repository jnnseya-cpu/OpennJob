import { describe, expect, it } from 'vitest';
import { diagnoseCampaign } from '../src';
import type { OutcomeEvent } from '../src';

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
