import { assertNoApplicantBilling, PRODUCT_IDS, type ProductId } from './products';
import { dateTime, ID_LEADING_ALNUM, object, oneOf, onlyKeys, requireKeys, str } from './validate';

/**
 * The shared communications gateway command (JNN Requirements v3, §14/§15). Transport only: it names
 * a template, a recipient reference and a purpose — never free text and never raw recipient details.
 * Both OpennJob and JNN-R produce it; the gateway checks authorisation, policy, budget and
 * idempotency itself.
 */
export type CommsPurpose =
  | 'ACCOUNT_VERIFICATION'
  | 'ACCOUNT_RECOVERY'
  | 'APPLICATION_RECEIPT'
  | 'TEST_INVITE'
  | 'TEST_REMINDER'
  | 'INTERVIEW_INVITE'
  | 'APPROVED_OUTCOME'
  | 'OFFER_NOTICE'
  | 'PLACEMENT_STATUS'
  | 'SERVICE_SUPPORT'
  | 'JOB_ALERT_MARKETING';
export const COMMS_PURPOSES: readonly CommsPurpose[] = [
  'ACCOUNT_VERIFICATION',
  'ACCOUNT_RECOVERY',
  'APPLICATION_RECEIPT',
  'TEST_INVITE',
  'TEST_REMINDER',
  'INTERVIEW_INVITE',
  'APPROVED_OUTCOME',
  'OFFER_NOTICE',
  'PLACEMENT_STATUS',
  'SERVICE_SUPPORT',
  'JOB_ALERT_MARKETING',
];

export type CommsChannel = 'EMAIL' | 'SMS' | 'IN_APP' | 'WHATSAPP_BUSINESS';
export const COMMS_CHANNELS: readonly CommsChannel[] = ['EMAIL', 'SMS', 'IN_APP', 'WHATSAPP_BUSINESS'];

export interface SharedCommsCommand {
  schema_version: 1;
  command_id: string;
  producer_product: ProductId;
  tenant_id: string;
  recipient_ref: string;
  thread_id: string;
  purpose: CommsPurpose;
  channel: CommsChannel;
  template_id: string;
  template_version: string;
  event_id: string;
  idempotency_key: string;
  policy_ref: string;
  subject_ref: string;
  delivery_deadline: string;
  created_at: string;
}

const KEYS: readonly (keyof SharedCommsCommand)[] = [
  'schema_version',
  'command_id',
  'producer_product',
  'tenant_id',
  'recipient_ref',
  'thread_id',
  'purpose',
  'channel',
  'template_id',
  'template_version',
  'event_id',
  'idempotency_key',
  'policy_ref',
  'subject_ref',
  'delivery_deadline',
  'created_at',
];

const ID = { min: 1, max: 128, pattern: ID_LEADING_ALNUM } as const;

export function validateSharedCommsCommand(input: unknown): SharedCommsCommand {
  const o = object(input, '');
  // Recipient details never travel in the command; a billing-shaped field is refused outright.
  assertNoApplicantBilling(o, '');
  onlyKeys(o, KEYS as readonly string[], '');
  requireKeys(o, KEYS as readonly string[], '');
  if (o.schema_version !== 1) oneOf(o.schema_version, ['1'], 'schema_version');
  return {
    schema_version: 1,
    command_id: str(o.command_id, 'command_id', ID),
    producer_product: oneOf(o.producer_product, PRODUCT_IDS, 'producer_product'),
    tenant_id: str(o.tenant_id, 'tenant_id', ID),
    recipient_ref: str(o.recipient_ref, 'recipient_ref', ID),
    thread_id: str(o.thread_id, 'thread_id', ID),
    purpose: oneOf(o.purpose, COMMS_PURPOSES, 'purpose'),
    channel: oneOf(o.channel, COMMS_CHANNELS, 'channel'),
    template_id: str(o.template_id, 'template_id', ID),
    template_version: str(o.template_version, 'template_version', ID),
    event_id: str(o.event_id, 'event_id', ID),
    idempotency_key: str(o.idempotency_key, 'idempotency_key', ID),
    policy_ref: str(o.policy_ref, 'policy_ref', ID),
    subject_ref: str(o.subject_ref, 'subject_ref', ID),
    delivery_deadline: dateTime(o.delivery_deadline, 'delivery_deadline'),
    created_at: dateTime(o.created_at, 'created_at'),
  };
}
