import { randomUUID } from 'node:crypto';

/**
 * Opaque identifiers. Every JNN-R record carries a prefixed, unguessable id (§14.6: "opaque
 * unique identifiers"). The prefix makes ids self-describing in logs and audit without
 * leaking anything personal.
 */
export type IdPrefix =
  | 'ten' // tenant
  | 'mem' // product membership
  | 'inv' // staff/client invitation
  | 'sess' // session (for revocation)
  | 'evt' // outbox event
  | 'aud' // audit entry
  | 'prospect'
  | 'contact'
  | 'client'
  | 'mandate'
  | 'req' // requisition
  | 'quote'
  | 'rubric'
  | 'ad'
  | 'job'
  | 'app' // application
  | 'doc'
  | 'claim'
  | 'blueprint'
  | 'item'
  | 'form'
  | 'assign' // test assignment
  | 'attempt'
  | 'resp' // response revision
  | 'mark'
  | 'assess' // composite assessment
  | 'packet'
  | 'review'
  | 'interview'
  | 'scorecard'
  | 'ref' // reference
  | 'challenge'
  | 'offer'
  | 'accept'
  | 'intent' // placement intent
  | 'thread'
  | 'msg'
  | 'receipt'
  | 'privacy'
  | 'run'; // agent run

export function makeId(prefix: IdPrefix): string {
  return `${prefix}_${randomUUID().replace(/-/g, '')}`;
}

/** A factory so tests can inject a deterministic sequence. */
export type NewId = (prefix: IdPrefix) => string;

export const defaultNewId: NewId = makeId;
