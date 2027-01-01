import { assertNoApplicantBilling, PRODUCT_IDS, type ProductId } from './products';
import { array, dateTime, ID_TOKEN, int, object, oneOf, onlyKeys, requireKeys, str } from './validate';

/**
 * The shared AI provider gateway request envelope (JNN Requirements v3, §15.4). A logical,
 * synthetic contract: it carries references and limits only, never raw candidate content. Both
 * OpennJob and JNN-R send the same envelope; the gateway enforces quota, isolation and the approved
 * model policy. `financial_limit_pence` is a ceiling for the provider call, not an applicant charge.
 */
export type ContextClassification = 'PUBLIC' | 'INTERNAL' | 'CONFIDENTIAL_PRODUCT_SCOPED';
export const CONTEXT_CLASSIFICATIONS: readonly ContextClassification[] = ['PUBLIC', 'INTERNAL', 'CONFIDENTIAL_PRODUCT_SCOPED'];

export interface SharedAiRequest {
  request_id: string;
  service_id: string;
  tenant_ref: string;
  workflow_id: string;
  agent_id: string;
  approved_model_policy_version: string;
  purpose: string;
  idempotency_key: string;
  trace_id: string;
  product_id: ProductId;
  source_refs: string[];
  context_classification: ContextClassification;
  token_limit: number;
  financial_limit_pence: number;
  deadline: string;
}

const KEYS: readonly (keyof SharedAiRequest)[] = [
  'request_id',
  'service_id',
  'tenant_ref',
  'workflow_id',
  'agent_id',
  'approved_model_policy_version',
  'purpose',
  'idempotency_key',
  'trace_id',
  'product_id',
  'source_refs',
  'context_classification',
  'token_limit',
  'financial_limit_pence',
  'deadline',
];

const TOKEN = { min: 1, max: 128, pattern: ID_TOKEN } as const;

export function validateSharedAiRequest(input: unknown): SharedAiRequest {
  const o = object(input, '');
  assertNoApplicantBilling(o, '');
  onlyKeys(o, KEYS as readonly string[], '');
  requireKeys(o, KEYS as readonly string[], '');
  const sources = array(o.source_refs, 'source_refs', { max: 50 });
  return {
    request_id: str(o.request_id, 'request_id', TOKEN),
    service_id: str(o.service_id, 'service_id', TOKEN),
    tenant_ref: str(o.tenant_ref, 'tenant_ref', TOKEN),
    workflow_id: str(o.workflow_id, 'workflow_id', TOKEN),
    agent_id: str(o.agent_id, 'agent_id', TOKEN),
    approved_model_policy_version: str(o.approved_model_policy_version, 'approved_model_policy_version', TOKEN),
    purpose: str(o.purpose, 'purpose', TOKEN),
    idempotency_key: str(o.idempotency_key, 'idempotency_key', TOKEN),
    trace_id: str(o.trace_id, 'trace_id', TOKEN),
    product_id: oneOf(o.product_id, PRODUCT_IDS, 'product_id'),
    source_refs: sources.map((s, i) => str(s, `source_refs[${i}]`, TOKEN)),
    context_classification: oneOf(o.context_classification, CONTEXT_CLASSIFICATIONS, 'context_classification'),
    token_limit: int(o.token_limit, 'token_limit', { min: 1 }),
    financial_limit_pence: int(o.financial_limit_pence, 'financial_limit_pence', { min: 0 }),
    deadline: dateTime(o.deadline, 'deadline'),
  };
}
