/**
 * JH-14 — outcome intelligence and bottleneck diagnosis, as pure deterministic logic. It computes
 * a funnel over rolling 7/14/30-day cohorts and overall from the candidate's OWN recorded
 * milestones, then raises hypotheses ONLY when the sample is large enough to support them. It never
 * invents a reason for rejection, never treats silence as rejection, and never retrains or changes
 * any threshold, profile, salary or target — it only suggests actions the candidate may accept,
 * reject or defer. No AI is involved.
 */

import type { FeedbackProvenance, OutcomeDisposition, OutcomeFeedbackRecord } from './career-types';

export interface OutcomeEvent {
  linkId: string;
  route: 'platform' | 'manual';
  submittedAt?: string;
  milestones: { eventType: string; occurredAt: string }[];
}

export interface FeedbackLine {
  linkId: string;
  disposition: OutcomeDisposition;
  provenance: FeedbackProvenance;
  occurredAt: string;
  /** Display-safe one-liner: a cause is stated as fact ONLY for explicit_feedback. */
  display: string;
  /** The candidate's exact words, passed through verbatim (never paraphrased into a cause). */
  quote?: string;
}

export interface OutcomeFeedbackSummary {
  schemaVersion: 'jh-feedback-v1';
  total: number;
  byProvenance: Record<FeedbackProvenance, number>;
  lines: FeedbackLine[];
  /** One honest caveat shown beside the feedback. */
  note: string;
}

const DISPOSITION_WORD: Record<OutcomeDisposition, string> = {
  rejected: 'Not progressed',
  withdrawn: 'You withdrew',
  no_response: 'No response yet',
  progressed: 'Progressed',
  on_hold: 'On hold',
  other: 'Outcome recorded',
};

/**
 * JH-14/JH-T39. Turn candidate-recorded outcomes into display-safe lines. The platform NEVER
 * invents a reason: a cause is only ever stated for `explicit_feedback` (the employer's own
 * words), observations are framed as the candidate's read, and an `ai_hypothesis` is always
 * marked unconfirmed. `no_response` is never called a rejection.
 */
export function summariseOutcomeFeedback(records: OutcomeFeedbackRecord[]): OutcomeFeedbackSummary {
  const byProvenance: Record<FeedbackProvenance, number> = { explicit_feedback: 0, candidate_observation: 0, ai_hypothesis: 0, unknown: 0 };
  const lines: FeedbackLine[] = [];
  const sorted = [...records].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
  for (const r of sorted) {
    byProvenance[r.provenance] += 1;
    const word = DISPOSITION_WORD[r.disposition];
    const quote = r.feedbackText?.trim() ? r.feedbackText.trim() : undefined;
    let display: string;
    if (r.provenance === 'explicit_feedback') {
      display = quote ? `${word}. The employer said: “${quote}”.` : `${word}. Employer feedback recorded.`;
    } else if (r.provenance === 'candidate_observation') {
      display = quote ? `${word}. Your note: “${quote}” (your observation, not the employer’s words).` : `${word}. You recorded an observation.`;
    } else if (r.provenance === 'ai_hypothesis') {
      display = quote ? `${word}. Possible (unconfirmed): “${quote}”. Not a stated reason.` : `${word}. A tentative suggestion only — no confirmed reason.`;
    } else {
      display = `${word}. No reason was given or recorded.`;
    }
    lines.push({ linkId: r.linkId, disposition: r.disposition, provenance: r.provenance, occurredAt: r.occurredAt, display, ...(quote ? { quote } : {}) });
  }
  return {
    schemaVersion: 'jh-feedback-v1',
    total: records.length,
    byProvenance,
    lines,
    note: 'Outcomes and any feedback are what you recorded. A reason is shown as fact only when it came from the employer; silence is never treated as a rejection.',
  };
}

export interface FunnelWindow {
  windowDays: number | null; // null = overall
  applications: number;
  screens: number;
  interviews: number;
  offers: number;
  rejections: number;
}

export type DiagnosisArea = 'targeting' | 'visibility' | 'cv_positioning' | 'interview_conversion' | 'application_delivery';

export interface Hypothesis {
  area: DiagnosisArea;
  confidence: 'low' | 'medium';
  note: string;
}

export interface Diagnosis {
  schemaVersion: 'jh-diagnosis-v1';
  funnels: FunnelWindow[];
  hypotheses: Hypothesis[];
  suggestedActions: string[];
  sampleNote: string;
}

const SCREEN_EVENTS = new Set(['recruiter_screen']);
const INTERVIEW_EVENTS = new Set(['interview_scheduled', 'interview_completed', 'final_stage']);
const OFFER_EVENTS = new Set(['offer_received', 'offer_accepted']);
const REJECT_EVENTS = new Set(['rejected']);

function windowFunnel(events: OutcomeEvent[], now: number, windowDays: number | null): FunnelWindow {
  const cutoff = windowDays === null ? -Infinity : now - windowDays * 86_400_000;
  const inWindow = (iso?: string): boolean => (iso ? new Date(iso).getTime() >= cutoff : false);
  let applications = 0;
  let screens = 0;
  let interviews = 0;
  let offers = 0;
  let rejections = 0;
  for (const e of events) {
    if (inWindow(e.submittedAt)) applications += 1;
    for (const m of e.milestones) {
      if (!inWindow(m.occurredAt)) continue;
      if (SCREEN_EVENTS.has(m.eventType)) screens += 1;
      else if (INTERVIEW_EVENTS.has(m.eventType)) interviews += 1;
      else if (OFFER_EVENTS.has(m.eventType)) offers += 1;
      else if (REJECT_EVENTS.has(m.eventType)) rejections += 1;
    }
  }
  return { windowDays, applications, screens, interviews, offers, rejections };
}

export function diagnoseCampaign(events: OutcomeEvent[], nowISO: string): Diagnosis {
  const now = new Date(nowISO).getTime();
  const funnels = [7, 14, 30, null].map((w) => windowFunnel(events, now, w));
  const overall = funnels[funnels.length - 1] as FunnelWindow;

  const hypotheses: Hypothesis[] = [];
  // Thresholds keep us from strong claims on tiny samples.
  if (overall.applications >= 5 && overall.screens === 0) {
    hypotheses.push({ area: 'targeting', confidence: 'medium', note: 'Several applications but no recruiter contact yet — the roles or targeting may be off, or your CV may not be reaching a human.' });
  }
  if (overall.screens >= 3 && overall.interviews === 0) {
    hypotheses.push({ area: 'cv_positioning', confidence: 'medium', note: 'Recruiter contact is happening but not converting to interviews — how your evidence is positioned for the role may need work.' });
  }
  if (overall.interviews >= 3 && overall.offers === 0) {
    hypotheses.push({ area: 'interview_conversion', confidence: 'medium', note: 'Interviews are happening but not converting to offers — interview preparation may be the bottleneck.' });
  }
  if (overall.applications < 5) {
    // Downgrade everything to low confidence on a small sample.
    for (const h of hypotheses) h.confidence = 'low';
  }

  const suggestedActions: string[] = [];
  for (const h of hypotheses) {
    if (h.area === 'targeting') suggestedActions.push('Review your target titles and add adjacent tracks in Positioning.');
    if (h.area === 'cv_positioning') suggestedActions.push('Use the Application Studio to see which essential requirements your CV is not evidencing.');
    if (h.area === 'interview_conversion') suggestedActions.push('Work through the Interview Room prep pack and STAR bank before your next interview.');
  }
  if (overall.applications === 0) suggestedActions.push('Capture and pursue your first opportunities to start building a picture.');
  suggestedActions.push('Clear any overdue follow-ups in Today’s plan.');

  const sampleNote = overall.applications < 5
    ? `Small sample (${overall.applications} application(s) recorded overall) — treat any pattern as a weak signal, not a cause.`
    : `Based on ${overall.applications} application(s) recorded overall and rolling 7/14/30-day windows.`;

  return { schemaVersion: 'jh-diagnosis-v1', funnels, hypotheses, suggestedActions: suggestedActions.slice(0, 5), sampleNote };
}
