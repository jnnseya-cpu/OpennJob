import { array, bool, date, dateTime, fail, int, object, oneOf, onlyKeys, requireKeys, str } from './validate';

/**
 * The OPTIONAL workforce bridge (JNN Workforce Solutions ↔ VERYX external integration, event
 * envelope v1). This is the ONE place VERYX appears — as the external counterparty on a handoff,
 * not as a product of JNN-R. The bridge is OFF by default: JNN-R is a complete recruitment platform
 * without it, and no live handoff happens until a real, authorised employer integration is in
 * place. This module validates the envelope's shape only; signed links, authorisation, replay and
 * inbox de-duplication must be implemented independently, and no raw CV, passport, NI, bank,
 * medical or tax detail ever travels in an event (the data schemas are closed).
 */
export const BRIDGE_ENABLED = false as const;

/** Refuses to process a bridge event while the bridge is off. Wire this in front of any future emit/consume. */
export function assertBridgeEnabled(enabled: boolean = BRIDGE_ENABLED): void {
  if (!enabled) fail('bridge', 'the workforce bridge is off (no authorised employer handoff integration is enabled)');
}

export type BridgeProducer = 'VERYX' | 'JNN_R';
export const BRIDGE_PRODUCERS: readonly BridgeProducer[] = ['VERYX', 'JNN_R'];

export type BridgeEventType =
  | 'RateQuoteApproved.v1'
  | 'PlacementRequested.v1'
  | 'PlacementAccepted.v1'
  | 'PlacementBlocked.v1'
  | 'AssignmentReadinessChanged.v1'
  | 'AssignmentStarted.v1'
  | 'AssignmentEnded.v1'
  | 'TimesheetAccepted.v1'
  | 'AssignmentInvoiceStatus.v1'
  | 'WorkerRecordAccessRevoked.v1';
export const BRIDGE_EVENT_TYPES: readonly BridgeEventType[] = [
  'RateQuoteApproved.v1',
  'PlacementRequested.v1',
  'PlacementAccepted.v1',
  'PlacementBlocked.v1',
  'AssignmentReadinessChanged.v1',
  'AssignmentStarted.v1',
  'AssignmentEnded.v1',
  'TimesheetAccepted.v1',
  'AssignmentInvoiceStatus.v1',
  'WorkerRecordAccessRevoked.v1',
];

const ROUTES = ['DIRECT_PAYE_SUPPLY', 'UMBRELLA_EMPLOYMENT_SUPPLY', 'DIRECT_EMPLOYMENT_INTERNAL', 'EXTERNAL_DIRECT_HIRE'] as const;
const SAFE_BLOCKERS = [
  'LEGAL_ROUTE_REVIEW',
  'EMPLOYER_REVIEW',
  'QUOTE_EXPIRED',
  'COMPLIANCE_REVIEW',
  'CONTRACT_REVIEW',
  'CREDIT_REVIEW',
  'KID_REVIEW',
  'PLACEMENT_CONFLICT',
  'DOCUMENT_REVIEW',
  'INTEGRATION_RECONCILIATION',
] as const;

export interface BridgeEvent {
  event_id: string;
  type: BridgeEventType;
  schema_version: 1;
  producer: BridgeProducer;
  tenant_link_id: string;
  aggregate_id: string;
  aggregate_version: number;
  occurred_at: string;
  correlation_id: string;
  causation_id: string | null;
  data: Record<string, unknown>;
}

// A tiny field-spec DSL so each event type's closed `data` schema reads as a table.
type FieldSpec =
  | { kind: 'id' }
  | { kind: 'str'; min?: number; max?: number }
  | { kind: 'int'; min?: number; max?: number }
  | { kind: 'bool' }
  | { kind: 'enum'; values: readonly string[] }
  | { kind: 'const'; value: string }
  | { kind: 'datetime' }
  | { kind: 'date' }
  | { kind: 'route' }
  | { kind: 'blockers'; min?: number };

interface DataSpec {
  /** The producer the contract binds this event type to, or null where either side may emit it. */
  producer: BridgeProducer | null;
  required: readonly string[];
  fields: Record<string, FieldSpec>;
  /** When true, `chain_version` becomes required if route is UMBRELLA_EMPLOYMENT_SUPPLY. */
  umbrellaChain?: boolean;
}

const ID: FieldSpec = { kind: 'id' };

const SPECS: Record<BridgeEventType, DataSpec> = {
  'RateQuoteApproved.v1': {
    producer: 'VERYX',
    required: ['quote_id', 'quote_version', 'route', 'employer_ref', 'client_ref', 'requisition_ref', 'valid_until', 'worker_rate_type', 'worker_rate_pence', 'rate_unit', 'currency'],
    fields: {
      quote_id: ID,
      quote_version: { kind: 'int', min: 1 },
      route: { kind: 'route' },
      employer_ref: ID,
      client_ref: ID,
      requisition_ref: ID,
      valid_until: { kind: 'datetime' },
      worker_rate_type: { kind: 'enum', values: ['GROSS_PAY', 'UMBRELLA_ASSIGNMENT_FUNDING'] },
      worker_rate_pence: { kind: 'int', min: 1 },
      rate_unit: { kind: 'enum', values: ['HOUR', 'DAY', 'WEEK'] },
      currency: { kind: 'const', value: 'GBP' },
    },
  },
  'PlacementRequested.v1': {
    producer: 'JNN_R',
    required: ['intent_id', 'application_ref', 'requisition_ref', 'transfer_token', 'client_ref', 'employer_ref', 'route', 'quote_id', 'quote_version', 'start_date', 'decision_ref', 'notice_ref', 'sharing_basis_ref'],
    umbrellaChain: true,
    fields: {
      intent_id: ID,
      application_ref: ID,
      requisition_ref: ID,
      transfer_token: { kind: 'str', min: 1, max: 512 },
      client_ref: ID,
      employer_ref: ID,
      agency_ref: ID,
      route: { kind: 'route' },
      quote_id: ID,
      quote_version: { kind: 'int', min: 1 },
      start_date: { kind: 'date' },
      end_date: { kind: 'date' },
      decision_ref: ID,
      notice_ref: ID,
      sharing_basis_ref: ID,
      kid_evidence_ref: ID,
      chain_version: { kind: 'int', min: 1 },
    },
  },
  'PlacementAccepted.v1': {
    producer: 'VERYX',
    required: ['intent_id', 'assignment_ref', 'employment_ref', 'readiness'],
    fields: {
      intent_id: ID,
      assignment_ref: ID,
      employment_ref: ID,
      readiness: { kind: 'enum', values: ['PENDING_CHECKS', 'READY_TO_START'] },
    },
  },
  'PlacementBlocked.v1': {
    producer: 'VERYX',
    required: ['intent_id', 'blockers'],
    fields: { intent_id: ID, blockers: { kind: 'blockers', min: 1 } },
  },
  'AssignmentReadinessChanged.v1': {
    producer: 'VERYX',
    required: ['assignment_ref', 'readiness', 'as_of', 'blockers'],
    fields: {
      assignment_ref: ID,
      readiness: { kind: 'enum', values: ['PENDING_CHECKS', 'READY_TO_START', 'ON_HOLD'] },
      as_of: { kind: 'datetime' },
      blockers: { kind: 'blockers' },
    },
  },
  'AssignmentStarted.v1': {
    producer: 'VERYX',
    required: ['assignment_ref', 'effective_date'],
    fields: { assignment_ref: ID, effective_date: { kind: 'date' }, redeploy_contact_permitted: { kind: 'bool' } },
  },
  'AssignmentEnded.v1': {
    producer: 'VERYX',
    required: ['assignment_ref', 'effective_date'],
    fields: { assignment_ref: ID, effective_date: { kind: 'date' }, redeploy_contact_permitted: { kind: 'bool' } },
  },
  'TimesheetAccepted.v1': {
    producer: 'VERYX',
    required: ['assignment_ref', 'period_ref', 'timesheet_status'],
    fields: { assignment_ref: ID, period_ref: ID, timesheet_status: { kind: 'const', value: 'ACCEPTED' } },
  },
  'AssignmentInvoiceStatus.v1': {
    producer: 'VERYX',
    required: ['assignment_ref', 'invoice_ref', 'invoice_status'],
    fields: {
      assignment_ref: ID,
      invoice_ref: ID,
      invoice_status: { kind: 'enum', values: ['DRAFT', 'ISSUED', 'PART_PAID', 'PAID', 'OVERDUE', 'DISPUTED', 'RECONCILED'] },
      authorised_amount_pence: { kind: 'int', min: 0 },
      currency: { kind: 'const', value: 'GBP' },
    },
  },
  'WorkerRecordAccessRevoked.v1': {
    producer: null,
    required: ['grant_ref', 'effective_at'],
    fields: { grant_ref: ID, effective_at: { kind: 'datetime' }, action: { kind: 'enum', values: ['REVOKE_LINK', 'REVIEW_RETENTION'] } },
  },
};

function validateField(value: unknown, spec: FieldSpec, path: string): void {
  switch (spec.kind) {
    case 'id':
      str(value, path, { min: 1, max: 128 });
      return;
    case 'str':
      str(value, path, { min: spec.min, max: spec.max });
      return;
    case 'int':
      int(value, path, { min: spec.min, max: spec.max });
      return;
    case 'bool':
      bool(value, path);
      return;
    case 'enum':
      oneOf(value, spec.values, path);
      return;
    case 'const':
      if (value !== spec.value) fail(path, `must be ${spec.value}`);
      return;
    case 'datetime':
      dateTime(value, path);
      return;
    case 'date':
      date(value, path);
      return;
    case 'route':
      oneOf(value, ROUTES, path);
      return;
    case 'blockers': {
      const items = array(value, path, { min: spec.min, max: 15 });
      const seen = new Set<string>();
      items.forEach((b, i) => {
        const v = oneOf(b, SAFE_BLOCKERS, `${path}[${i}]`);
        if (seen.has(v)) fail(`${path}[${i}]`, 'blockers must be unique');
        seen.add(v);
      });
      return;
    }
  }
}

function validateBridgeData(type: BridgeEventType, data: Record<string, unknown>): void {
  const spec = SPECS[type];
  onlyKeys(data, Object.keys(spec.fields), 'data');
  requireKeys(data, spec.required, 'data');
  if (spec.umbrellaChain && data.route === 'UMBRELLA_EMPLOYMENT_SUPPLY' && !('chain_version' in data)) {
    fail('data.chain_version', 'is required for an umbrella employment supply route');
  }
  for (const [key, value] of Object.entries(data)) {
    const fieldSpec = spec.fields[key];
    if (fieldSpec) validateField(value, fieldSpec, `data.${key}`);
  }
}

const ENVELOPE_KEYS = ['event_id', 'type', 'schema_version', 'producer', 'tenant_link_id', 'aggregate_id', 'aggregate_version', 'occurred_at', 'correlation_id', 'causation_id', 'data'] as const;

/**
 * Validate a workforce bridge event envelope and its type-specific `data`. Note: this is a pure
 * shape check; it does NOT enable the bridge. Processing an event still requires `assertBridgeEnabled`.
 */
export function validateBridgeEvent(input: unknown): BridgeEvent {
  const o = object(input, '');
  onlyKeys(o, ENVELOPE_KEYS as readonly string[], '');
  requireKeys(o, ENVELOPE_KEYS as readonly string[], '');
  if (o.schema_version !== 1) fail('schema_version', 'must be 1');
  const type = oneOf(o.type, BRIDGE_EVENT_TYPES, 'type');
  const producer = oneOf(o.producer, BRIDGE_PRODUCERS, 'producer');
  const spec = SPECS[type];
  if (spec.producer && producer !== spec.producer) fail('producer', `for ${type} must be ${spec.producer}`);
  const data = object(o.data, 'data');
  validateBridgeData(type, data);
  return {
    event_id: str(o.event_id, 'event_id', { min: 1, max: 128 }),
    type,
    schema_version: 1,
    producer,
    tenant_link_id: str(o.tenant_link_id, 'tenant_link_id', { min: 1, max: 128 }),
    aggregate_id: str(o.aggregate_id, 'aggregate_id', { min: 1, max: 128 }),
    aggregate_version: int(o.aggregate_version, 'aggregate_version', { min: 1 }),
    occurred_at: dateTime(o.occurred_at, 'occurred_at'),
    correlation_id: str(o.correlation_id, 'correlation_id', { min: 1, max: 128 }),
    causation_id: o.causation_id === null ? null : str(o.causation_id, 'causation_id', { min: 0, max: 128 }),
    data,
  };
}
