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
  | 'base' // job base version (§17)
  | 'lpol' // local policy version
  | 'lcase' // local distance/clearance case
  | 'isess' // integrity test session
  | 'icase' // integrity case
  | 'iverif' // authenticity verification
  | 'role' // role responsibility version
  | 'bpv2' // five-domain blueprint v2
  | 'fee' // placement fee obligation
  | 'guar' // fee guarantee case
  | 'xfer' // transfer-fee assessment
  | 'perm' // permanent offer / hire
  | 'after' // aftercare task
  | 'wav' // work arrangement version (§19)
  | 'paypub' // approved public pay projection
  | 'proj' // public job projection
  | 'savj' // saved job
  | 'savs' // saved search
  | 'alrt' // alert subscription
  | 'unsub' // one-use unsubscribe token
  | 'run'; // agent run

export function makeId(prefix: IdPrefix): string {
  return `${prefix}_${randomUUID().replace(/-/g, '')}`;
}

/** A factory so tests can inject a deterministic sequence. */
export type NewId = (prefix: IdPrefix) => string;

export const defaultNewId: NewId = makeId;
