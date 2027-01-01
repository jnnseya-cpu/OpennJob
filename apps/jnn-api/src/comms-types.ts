import type { CommsChannel, CommsPurpose } from '@jnn/core';

/**
 * A message handed to the shared communications gateway (R34, §14/§15). It is transport metadata
 * only — a template, a purpose, opaque recipient/subject references and a delivery deadline. It
 * NEVER holds the recipient's address, the message body or any personal data. JNN-R only ever
 * produces JNN_R-scoped commands; one product's comms never cross into another's.
 */
export type CommsStatus = 'queued' | 'sent' | 'delivered' | 'failed';

export interface CommsMessage {
  id: string;
  product: 'JNN_R';
  tenantId: string;
  commandId: string;
  threadId: string;
  subjectRef: string;
  recipientRef: string;
  purpose: CommsPurpose;
  channel: CommsChannel;
  templateId: string;
  templateVersion: string;
  eventId: string;
  idempotencyKey: string;
  policyRef: string;
  deliveryDeadline: string;
  status: CommsStatus;
  providerRef: string | null;
  createdAt: string;
  version: number;
}
