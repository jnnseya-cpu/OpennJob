import { describe, expect, it } from 'vitest';
import { assertPermanentTransition, canPermanentTransition, chargesExternalFee, isPermanentTerminal, isTemporarySupplyRoute, REQUISITION_ROUTES } from '../src/index';

describe('requisition routes (§16.1)', () => {
  it('has the six first-class routes', () => {
    expect(REQUISITION_ROUTES).toHaveLength(6);
    expect(REQUISITION_ROUTES).toContain('PERMANENT_EXTERNAL_INTRODUCTION');
    expect(REQUISITION_ROUTES).toContain('PERMANENT_INTERNAL_GROUP_HIRE');
  });

  it('only temp routes use the payroll/assignment path', () => {
    expect(isTemporarySupplyRoute('TEMP_DIRECT_PAYE')).toBe(true);
    expect(isTemporarySupplyRoute('TEMP_UMBRELLA')).toBe(true);
    expect(isTemporarySupplyRoute('PERMANENT_EXTERNAL_INTRODUCTION')).toBe(false);
    expect(isTemporarySupplyRoute('PERMANENT_INTERNAL_GROUP_HIRE')).toBe(false);
  });

  it('an internal/group hire charges no external recruitment fee', () => {
    expect(chargesExternalFee('PERMANENT_EXTERNAL_INTRODUCTION')).toBe(true);
    expect(chargesExternalFee('FIXED_TERM_EXTERNAL_DIRECT_HIRE')).toBe(true);
    expect(chargesExternalFee('PERMANENT_INTERNAL_GROUP_HIRE')).toBe(false);
  });
});

describe('permanent placement lifecycle (§16.3)', () => {
  it('walks handoff → accepted → clearance → start → aftercare → guarantee → closed', () => {
    expect(canPermanentTransition('PERM_EMPLOYER_HANDOFF_PENDING', 'PERM_EMPLOYER_ACCEPTED')).toBe(true);
    expect(canPermanentTransition('PERM_EMPLOYER_ACCEPTED', 'PERM_LOCAL_CLEARANCE_AND_READINESS')).toBe(true);
    expect(canPermanentTransition('PERM_LOCAL_CLEARANCE_AND_READINESS', 'PERM_START_CONFIRMED')).toBe(true);
    expect(canPermanentTransition('PERM_START_CONFIRMED', 'PERM_AFTERCARE_ACTIVE')).toBe(true);
    expect(canPermanentTransition('PERM_AFTERCARE_ACTIVE', 'GUARANTEE_REVIEW')).toBe(true);
    expect(canPermanentTransition('GUARANTEE_REVIEW', 'PLACEMENT_CLOSED')).toBe(true);
    expect(isPermanentTerminal('PLACEMENT_CLOSED')).toBe(true);
  });

  it('never creates a temporary assignment stage from a permanent one', () => {
    expect(canPermanentTransition('PERM_START_CONFIRMED', 'PERM_EMPLOYER_HANDOFF_PENDING')).toBe(false);
  });

  it('an employer block is adverse and needs a recorded human decision', () => {
    expect(() => assertPermanentTransition('PERM_EMPLOYER_HANDOFF_PENDING', 'PERM_EMPLOYER_BLOCKED')).toThrow(/human decision/);
    expect(assertPermanentTransition('PERM_EMPLOYER_HANDOFF_PENDING', 'PERM_EMPLOYER_BLOCKED', { humanDecision: true })).toBe('PERM_EMPLOYER_BLOCKED');
  });
});
