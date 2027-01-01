import { describe, expect, it } from 'vitest';
import { addWorkingDays, planDay } from '../src';
import type { PlanSignal } from '../src';

/** JH-12 follow-up maths + daily planner. Deterministic; no I/O. */

describe('addWorkingDays', () => {
  it('skips weekends and keeps the time of day', () => {
    // 2027-01-01 is a Friday. +1 working day → Monday 2027-01-04.
    expect(addWorkingDays('2027-01-01T09:30:00.000Z', 1)).toBe('2027-01-04T09:30:00.000Z');
    // +3 working days from Friday → Wednesday.
    expect(addWorkingDays('2027-01-01T09:30:00.000Z', 3)).toBe('2027-01-06T09:30:00.000Z');
  });
  it('returns the same instant for n <= 0', () => {
    expect(addWorkingDays('2027-01-01T09:30:00.000Z', 0)).toBe('2027-01-01T09:30:00.000Z');
  });
});

describe('planDay', () => {
  const now = '2027-01-04T09:00:00.000Z';
  const signals: PlanSignal[] = [
    { kind: 'prep', ref: 'p1', label: 'Close an evidence gap' },
    { kind: 'qualified_opportunity', ref: 'o1', label: 'Apply to role A', score: 90, dueAt: '2027-01-05T09:00:00.000Z' },
    { kind: 'interview', ref: 'i1', label: 'Interview tomorrow', dueAt: '2027-01-05T10:00:00.000Z' },
    { kind: 'overdue_followup', ref: 'f1', label: 'Chase application B' },
    { kind: 'uncertain', ref: 'u1', label: 'Resolve uncertain submission' },
    { kind: 'network', ref: 'n1', label: 'Message a contact' },
    { kind: 'prep', ref: 'p2', label: 'Second prep action' },
    { kind: 'network', ref: 'n2', label: 'Second network action' },
  ];

  it('orders by tier and caps the top five, allowing one network and one prep', () => {
    const { top, backlog } = planDay(signals, now);
    expect(top.map((t) => t.kind)).toEqual(['interview', 'uncertain', 'overdue_followup', 'qualified_opportunity', 'network']);
    expect(top).toHaveLength(5);
    // The second network and both prep actions fall to the backlog (one-per-kind cap + five-slot cap).
    expect(backlog.map((b) => b.ref).sort()).toEqual(['n2', 'p1', 'p2']);
    expect(top[0]?.reason).toContain('48 hours');
  });
});
