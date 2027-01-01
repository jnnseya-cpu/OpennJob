/**
 * JH-12 — follow-up scheduling maths and the daily action planner, as pure deterministic logic.
 * It never invokes AI, never sends anything, and adds no cron infrastructure; the API drives it
 * from the existing scheduler and repository. Working-day arithmetic is DST-safe because it steps
 * whole UTC calendar days and only checks the weekday.
 */

/** Default working days: Monday–Friday (ISO weekday 1–5). */
export const DEFAULT_WORKING_DAYS: readonly number[] = [1, 2, 3, 4, 5];

const isoWeekday = (d: Date): number => ((d.getUTCDay() + 6) % 7) + 1; // 1=Mon .. 7=Sun

/** Add `n` working days to an ISO timestamp, keeping the time-of-day, counting only working days. */
export function addWorkingDays(fromISO: string, n: number, workingDays: readonly number[] = DEFAULT_WORKING_DAYS): string {
  const set = new Set(workingDays.length ? workingDays : DEFAULT_WORKING_DAYS);
  const d = new Date(fromISO);
  let remaining = Math.max(0, Math.floor(n));
  while (remaining > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (set.has(isoWeekday(d))) remaining -= 1;
  }
  return d.toISOString();
}

/** The default candidate-review follow-up offsets (working days) after a reported submission. */
export const FOLLOWUP_SEQUENCE: readonly number[] = [3, 7, 12];

export type PlanSignalKind = 'interview' | 'uncertain' | 'overdue_followup' | 'qualified_opportunity' | 'network' | 'prep';

export interface PlanSignal {
  kind: PlanSignalKind;
  ref: string;
  label: string;
  dueAt?: string;
  /** Advisory priority score, for qualified_opportunity ordering. */
  score?: number;
  coverage?: number;
}

export interface PlannedAction {
  ref: string;
  kind: PlanSignalKind;
  label: string;
  reason: string;
}

// Tier order straight from the spec (1 = most urgent).
const TIER: Record<PlanSignalKind, number> = {
  interview: 1,
  uncertain: 2,
  overdue_followup: 3,
  qualified_opportunity: 4,
  network: 5,
  prep: 6,
};
const REASON: Record<PlanSignalKind, string> = {
  interview: 'Interview within 48 hours or a deadline today.',
  uncertain: 'An application needs you to resolve an uncertain or blocked step.',
  overdue_followup: 'A follow-up is overdue with no recorded reply.',
  qualified_opportunity: 'A high-priority opportunity due soon.',
  network: 'One relevant network action.',
  prep: 'Preparation or an evidence gap to close.',
};

/**
 * Deterministically choose up to five high-value next actions and an ordered backlog. Ordering is
 * by tier, then soonest due, then higher advisory score; at most one network and one prep action
 * reach the top five (the rest stay in the backlog).
 */
export function planDay(signals: PlanSignal[], nowISO: string): { top: PlannedAction[]; backlog: PlannedAction[] } {
  const now = new Date(nowISO).getTime();
  const sorted = [...signals].sort((a, b) => {
    if (TIER[a.kind] !== TIER[b.kind]) return TIER[a.kind] - TIER[b.kind];
    const da = a.dueAt ? new Date(a.dueAt).getTime() : now + 1e13;
    const db = b.dueAt ? new Date(b.dueAt).getTime() : now + 1e13;
    if (da !== db) return da - db;
    return (b.score ?? 0) - (a.score ?? 0);
  });
  const toAction = (s: PlanSignal): PlannedAction => ({ ref: s.ref, kind: s.kind, label: s.label, reason: REASON[s.kind] });

  const top: PlannedAction[] = [];
  const backlog: PlannedAction[] = [];
  let usedNetwork = false;
  let usedPrep = false;
  for (const s of sorted) {
    const capHit = (s.kind === 'network' && usedNetwork) || (s.kind === 'prep' && usedPrep);
    if (top.length < 5 && !capHit) {
      top.push(toAction(s));
      if (s.kind === 'network') usedNetwork = true;
      if (s.kind === 'prep') usedPrep = true;
    } else {
      backlog.push(toAction(s));
    }
  }
  return { top, backlog };
}
