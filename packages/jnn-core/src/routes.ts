import { fail } from './validate';

/**
 * Requisition routes and the permanent placement lifecycle (JNN Requirements v5, §16.1–16.3).
 * Not every worker goes through temporary payroll: permanent and internal hires are first-class.
 * The route fixes who the legal employer is and the commercial model; it is assessed by the legal
 * owner at mandate, never relabelled by advertised contract length or fee. The common recruitment
 * lifecycle runs up to the final human decision; AFTER an accepted offer the permanent routes use
 * their own employer-handoff → local-clearance → start → aftercare → guarantee chain, and never
 * create a temporary ASSIGNMENT_ACTIVE/END/REDEPLOY automatically.
 */
export type RequisitionRoute =
  | 'TEMP_DIRECT_PAYE'
  | 'TEMP_UMBRELLA'
  | 'PERMANENT_EXTERNAL_INTRODUCTION'
  | 'FIXED_TERM_EXTERNAL_DIRECT_HIRE'
  | 'PERMANENT_INTERNAL_GROUP_HIRE'
  | 'TEMP_TO_PERM_CONVERSION';
export const REQUISITION_ROUTES: readonly RequisitionRoute[] = [
  'TEMP_DIRECT_PAYE', 'TEMP_UMBRELLA', 'PERMANENT_EXTERNAL_INTRODUCTION',
  'FIXED_TERM_EXTERNAL_DIRECT_HIRE', 'PERMANENT_INTERNAL_GROUP_HIRE', 'TEMP_TO_PERM_CONVERSION',
];

/** Routes supplied via a temporary-worker payroll/assignment path (KID, AWR, timesheets). */
export const TEMPORARY_SUPPLY_ROUTES: readonly RequisitionRoute[] = ['TEMP_DIRECT_PAYE', 'TEMP_UMBRELLA'];
/** Routes where the client is the direct legal employer and JNN earns a recruitment/introduction fee. */
export const DIRECT_HIRE_ROUTES: readonly RequisitionRoute[] = ['PERMANENT_EXTERNAL_INTRODUCTION', 'FIXED_TERM_EXTERNAL_DIRECT_HIRE', 'PERMANENT_INTERNAL_GROUP_HIRE'];

export function isTemporarySupplyRoute(route: RequisitionRoute): boolean {
  return TEMPORARY_SUPPLY_ROUTES.includes(route);
}
/** Whether the route charges an external recruitment fee (internal/group hire does not). */
export function chargesExternalFee(route: RequisitionRoute): boolean {
  return route === 'PERMANENT_EXTERNAL_INTRODUCTION' || route === 'FIXED_TERM_EXTERNAL_DIRECT_HIRE';
}

/** Permanent placement stages AFTER the common lifecycle's accepted offer. */
export type PermanentStage =
  | 'PERM_EMPLOYER_HANDOFF_PENDING' | 'PERM_EMPLOYER_ACCEPTED' | 'PERM_EMPLOYER_BLOCKED'
  | 'PERM_LOCAL_CLEARANCE_AND_READINESS' | 'PERM_START_CONFIRMED' | 'PERM_AFTERCARE_ACTIVE'
  | 'GUARANTEE_REVIEW' | 'PLACEMENT_CLOSED';
export const PERMANENT_STAGES: readonly PermanentStage[] = [
  'PERM_EMPLOYER_HANDOFF_PENDING', 'PERM_EMPLOYER_ACCEPTED', 'PERM_EMPLOYER_BLOCKED',
  'PERM_LOCAL_CLEARANCE_AND_READINESS', 'PERM_START_CONFIRMED', 'PERM_AFTERCARE_ACTIVE',
  'GUARANTEE_REVIEW', 'PLACEMENT_CLOSED',
];

const PERM_EDGES: Record<PermanentStage, readonly PermanentStage[]> = {
  PERM_EMPLOYER_HANDOFF_PENDING: ['PERM_EMPLOYER_ACCEPTED', 'PERM_EMPLOYER_BLOCKED'],
  PERM_EMPLOYER_ACCEPTED: ['PERM_LOCAL_CLEARANCE_AND_READINESS'],
  PERM_EMPLOYER_BLOCKED: ['PLACEMENT_CLOSED'],
  PERM_LOCAL_CLEARANCE_AND_READINESS: ['PERM_START_CONFIRMED'],
  PERM_START_CONFIRMED: ['PERM_AFTERCARE_ACTIVE'],
  PERM_AFTERCARE_ACTIVE: ['GUARANTEE_REVIEW', 'PLACEMENT_CLOSED'],
  GUARANTEE_REVIEW: ['PLACEMENT_CLOSED'],
  PLACEMENT_CLOSED: [],
};

/** The employer block is the adverse permanent outcome and needs a recorded human decision. */
export const PERMANENT_ADVERSE: readonly PermanentStage[] = ['PERM_EMPLOYER_BLOCKED'];

export interface PermanentTransitionContext {
  humanDecision?: boolean;
}

export function canPermanentTransition(from: PermanentStage, to: PermanentStage): boolean {
  return PERM_EDGES[from].includes(to);
}

export function assertPermanentTransition(from: PermanentStage, to: PermanentStage, ctx: PermanentTransitionContext = {}): PermanentStage {
  if (!canPermanentTransition(from, to)) fail('permanent_stage', `cannot move from ${from} to ${to}`);
  if (PERMANENT_ADVERSE.includes(to) && !ctx.humanDecision) {
    fail('permanent_stage', `${to} is an adverse outcome and requires a recorded human decision`);
  }
  return to;
}

export function isPermanentTerminal(stage: PermanentStage): boolean {
  return PERM_EDGES[stage].length === 0;
}
