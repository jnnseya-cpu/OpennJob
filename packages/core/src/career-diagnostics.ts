/**
 * JH-14 — outcome intelligence and bottleneck diagnosis, as pure deterministic logic. It computes
 * a funnel over rolling 7/14/30-day cohorts and overall from the candidate's OWN recorded
 * milestones, then raises hypotheses ONLY when the sample is large enough to support them. It never
 * invents a reason for rejection, never treats silence as rejection, and never retrains or changes
 * any threshold, profile, salary or target — it only suggests actions the candidate may accept,
 * reject or defer. No AI is involved.
 */

export interface OutcomeEvent {
  linkId: string;
  route: 'platform' | 'manual';
  submittedAt?: string;
  milestones: { eventType: string; occurredAt: string }[];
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
