import { describe, expect, it } from 'vitest';
import { allowedTransitions, APPLICATION_STAGES, assertTransition, canTransition, ContractError, isAdverseOutcome, isTerminal } from '../src/index';
import type { ApplicationStage } from '../src/index';

describe('application lifecycle', () => {
  it('walks the happy path from draft to an active assignment', () => {
    const path: ApplicationStage[] = [
      'DRAFT',
      'SUBMITTED',
      'INTAKE_VALIDATION',
      'CV_AND_APPLICATION_ASSESSMENT',
      'ASSESSMENT_PLAN_ASSIGNED',
      'TESTS_INVITED',
      'TESTS_IN_PROGRESS',
      'TESTS_SUBMITTED',
      'TEST_MARKING_REVIEW',
      'PREINTERVIEW_PACKET_READY',
      'HUMAN_REVIEW_PENDING',
      'HUMAN_INTERVIEW_APPROVED',
      'INTERVIEW_SCHEDULED',
      'HUMAN_INTERVIEW_COMPLETED',
      'INTERVIEW_SCORECARD_REVIEW',
      'HUMAN_FINAL_DECISION',
      'CONDITIONAL_OFFER',
      'ACCEPTED',
      'PLACEMENT_HANDOFF_PENDING',
      'EMPLOYER_ACCEPTED',
      'EMPLOYMENT_READY',
      'START_CONFIRMED',
      'ASSIGNMENT_ACTIVE',
      'END',
    ];
    for (let i = 0; i + 1 < path.length; i += 1) {
      const from = path[i];
      const to = path[i + 1];
      if (from && to) expect(canTransition(from, to, { humanDecision: true })).toBe(true);
    }
  });

  it('never schedules an interview except from an approved human decision', () => {
    for (const stage of APPLICATION_STAGES) {
      if (stage !== 'HUMAN_INTERVIEW_APPROVED') expect(allowedTransitions(stage)).not.toContain('INTERVIEW_SCHEDULED');
    }
    expect(allowedTransitions('HUMAN_INTERVIEW_APPROVED')).toContain('INTERVIEW_SCHEDULED');
  });

  it('refuses an adverse outcome without a recorded human decision', () => {
    expect(() => assertTransition('HUMAN_REVIEW_PENDING', 'HUMAN_NOT_PROGRESSED')).toThrow(/recorded human decision/);
    expect(() => assertTransition('HUMAN_REVIEW_PENDING', 'HUMAN_NOT_PROGRESSED', { humanDecision: true })).not.toThrow();
    expect(() => assertTransition('PLACEMENT_HANDOFF_PENDING', 'EMPLOYER_BLOCKED')).toThrow(ContractError);
    expect(isAdverseOutcome('HUMAN_NOT_PROGRESSED')).toBe(true);
    expect(isAdverseOutcome('DECLINED')).toBe(false);
  });

  it('lets a candidate withdraw and a posting close from any live stage, with no decision gate', () => {
    for (const stage of APPLICATION_STAGES) {
      if (isTerminal(stage)) continue;
      expect(canTransition(stage, 'WITHDRAWN')).toBe(true);
      expect(canTransition(stage, 'JOB_CLOSED')).toBe(true);
    }
  });

  it('does not let the waitlist silently expire into rejection (only an explicit human decision)', () => {
    expect(canTransition('HUMAN_WAITLIST', 'HUMAN_NOT_PROGRESSED')).toBe(false);
    expect(canTransition('HUMAN_WAITLIST', 'HUMAN_NOT_PROGRESSED', { humanDecision: true })).toBe(true);
    // It can always go back into review or forward to an approved interview.
    expect(canTransition('HUMAN_WAITLIST', 'HUMAN_REVIEW_PENDING')).toBe(true);
  });

  it('treats end states as terminal with no onward move', () => {
    for (const stage of ['HUMAN_NOT_PROGRESSED', 'DECLINED', 'EXPIRED', 'EMPLOYER_BLOCKED', 'END', 'WITHDRAWN', 'JOB_CLOSED'] as ApplicationStage[]) {
      expect(isTerminal(stage)).toBe(true);
      expect(allowedTransitions(stage)).toEqual([]);
    }
  });

  it('rejects a move that is not in the graph', () => {
    expect(canTransition('DRAFT', 'ASSIGNMENT_ACTIVE')).toBe(false);
    expect(() => assertTransition('DRAFT', 'ASSIGNMENT_ACTIVE')).toThrow(/cannot move to/);
  });

  it('allows the follow-up loop back into assessment or review', () => {
    expect(canTransition('HUMAN_FOLLOWUP', 'CV_AND_APPLICATION_ASSESSMENT')).toBe(true);
    expect(canTransition('HUMAN_FOLLOWUP', 'HUMAN_REVIEW_PENDING')).toBe(true);
  });
});
