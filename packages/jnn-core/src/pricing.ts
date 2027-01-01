import { fail, object, onlyKeys, str } from './validate';

/**
 * V7 binding commercial controls (§V7 overlay). These are conservative, deterministic gates — NOT
 * a live treasury ledger, a payroll system or permission to withhold anyone's pay. They never
 * suppress a lawful statutory/AWR wage and never prefer a creditor; a failing gate holds NEW
 * commitments and escalates to a human, while existing earned wages and obligations are protected.
 */

/**
 * The minimum billable rate (minor units) that still clears the approved margin floor, given the
 * fully-loaded cost and the billable units. floor = ceil(cost / (units * (1 - marginBps/10000))).
 * Exact integer arithmetic on BigInt — a rate is never waved through on a rounded figure.
 */
export function minRateMinor(costMinor: number, billableUnits: number, marginFloorBps: number): number {
  if (!Number.isInteger(costMinor) || costMinor < 0) fail('cost_minor', 'must be a non-negative integer');
  if (!Number.isInteger(billableUnits) || billableUnits <= 0) fail('billable_units', 'must be a positive integer');
  if (!Number.isInteger(marginFloorBps) || marginFloorBps < 0 || marginFloorBps >= 10000) fail('margin_floor_bps', 'must be in [0, 10000)');
  // cost / (units * (1 - m/10000)) = cost*10000 / (units * (10000 - m)); take the ceiling.
  const num = BigInt(costMinor) * 10000n;
  const den = BigInt(billableUnits) * BigInt(10000 - marginFloorBps);
  const ceil = (num + den - 1n) / den;
  return Number(ceil);
}

/** Whether a proposed rate clears the margin floor. At or above the minimum passes. */
export function clearsMarginFloor(rateMinor: number, costMinor: number, billableUnits: number, marginFloorBps: number): boolean {
  return rateMinor >= minRateMinor(costMinor, billableUnits, marginFloorBps);
}

export interface CashScenario {
  openingMinor: number;
  reserveMinor: number;
  weeklyCostMinor: number;
  weeklyReceiptMinor: number;
  /** The first week (1-based) in which a receipt lands. */
  firstReceiptWeek: number;
  weeks: number;
  /** Extra already-cleared funds added to the opening balance. */
  clearedExtraMinor: number;
}

/**
 * A conservative weekly-bucket cash model. Returns the funding gap: how much must be reserved now
 * so the balance never drops below the required reserve across the horizon. A positive gap means
 * new commitments are held and a director escalation is required before any new start — it never
 * authorises delaying an earned wage.
 */
export function fundingGapMinor(s: CashScenario): number {
  let balance = s.openingMinor + s.clearedExtraMinor;
  let trough = balance;
  for (let w = 1; w <= s.weeks; w++) {
    if (w >= s.firstReceiptWeek) balance += s.weeklyReceiptMinor;
    balance -= s.weeklyCostMinor;
    if (balance < trough) trough = balance;
  }
  return Math.max(0, s.reserveMinor - trough);
}

export const GATE_SCOPES = ['ADVERTISEMENT', 'OFFER', 'NEW_START', 'LIVE_REVIEW'] as const;
export const GATE_STATES = ['APPROVED', 'HOLD_NEW_COMMITMENTS', 'REVIEW_REQUIRED', 'EXPIRED'] as const;
export const GATE_REASON_CODES = ['PAY_EVIDENCE', 'LEGAL', 'MARGIN', 'CREDIT', 'CASH', 'EXPIRED', 'MATERIAL_CHANGE', 'RESERVATION', 'NOT_VERIFIED'] as const;
export type GateScope = (typeof GATE_SCOPES)[number];
export type GateState = (typeof GATE_STATES)[number];
export type GateReasonCode = (typeof GATE_REASON_CODES)[number];

export interface CommercialGateStatus {
  decision_ref: string;
  entity_ref: string;
  job_or_assignment_ref: string;
  revision_ref: string;
  scope: GateScope;
  state: GateState;
  expires_at: string;
  approved_at?: string;
  approval_evidence_ref?: string;
  reason_codes: GateReasonCode[];
}

const ID = { min: 1, max: 100 } as const;

/**
 * Validate a commercial-gate status against the shared contract. An APPROVED gate must carry the
 * approval evidence and timestamp and may list NO reason codes; any non-approved state must list at
 * least one reason code. The record never carries a private balance or finance figure.
 */
export function validateCommercialGate(input: unknown): CommercialGateStatus {
  const o = object(input, 'gate');
  onlyKeys(o, ['decision_ref', 'entity_ref', 'job_or_assignment_ref', 'revision_ref', 'scope', 'state', 'expires_at', 'approved_at', 'approval_evidence_ref', 'reason_codes'], 'gate');
  const decision_ref = str(o.decision_ref, 'gate.decision_ref', ID);
  const entity_ref = str(o.entity_ref, 'gate.entity_ref', ID);
  const job_or_assignment_ref = str(o.job_or_assignment_ref, 'gate.job_or_assignment_ref', ID);
  const revision_ref = str(o.revision_ref, 'gate.revision_ref', ID);
  if (!GATE_SCOPES.includes(o.scope as GateScope)) fail('gate.scope', 'is not an approved scope');
  if (!GATE_STATES.includes(o.state as GateState)) fail('gate.state', 'is not an approved state');
  const expires_at = str(o.expires_at, 'gate.expires_at', { max: 40 });
  if (!isArr(o.reason_codes)) fail('gate.reason_codes', 'must be an array');
  const reason_codes = o.reason_codes.map((c, i) => {
    if (!GATE_REASON_CODES.includes(c as GateReasonCode)) fail(`gate.reason_codes[${i}]`, 'is not an approved reason code');
    return c as GateReasonCode;
  });
  if (new Set(reason_codes).size !== reason_codes.length) fail('gate.reason_codes', 'must be unique');

  const state = o.state as GateState;
  const out: CommercialGateStatus = { decision_ref, entity_ref, job_or_assignment_ref, revision_ref, scope: o.scope as GateScope, state, expires_at, reason_codes };
  if (state === 'APPROVED') {
    if (!('approval_evidence_ref' in o) || !('approved_at' in o)) fail('gate', 'an approved gate needs approval evidence and timestamp');
    out.approval_evidence_ref = str(o.approval_evidence_ref, 'gate.approval_evidence_ref', ID);
    out.approved_at = str(o.approved_at, 'gate.approved_at', { max: 40 });
    if (reason_codes.length !== 0) fail('gate.reason_codes', 'an approved gate carries no reason codes');
  } else {
    if (reason_codes.length < 1) fail('gate.reason_codes', 'a non-approved gate must record at least one reason code');
    if ('approval_evidence_ref' in o) out.approval_evidence_ref = str(o.approval_evidence_ref, 'gate.approval_evidence_ref', ID);
    if ('approved_at' in o) out.approved_at = str(o.approved_at, 'gate.approved_at', { max: 40 });
  }
  return out;
}

function isArr(v: unknown): v is unknown[] {
  return Array.isArray(v);
}
