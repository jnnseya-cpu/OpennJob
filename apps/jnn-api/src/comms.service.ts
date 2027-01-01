import { Inject, Injectable } from '@nestjs/common';
import { validateSharedCommsCommand, ContractError, type CommsChannel, type CommsPurpose } from '@jnn/core';
import type { Actor } from './auth';
import { JNN_DEPS } from './auth';
import { requireCapability } from './access';
import type { JnnDeps } from './deps';
import { conflict, notFound, validation } from './errors';
import { appendAudit, appendOutbox } from './ledger';
import type { CommsMessage } from './comms-types';

export interface EnqueueCommsInput {
  recipientRef: string;
  threadId: string;
  subjectRef: string;
  purpose: CommsPurpose;
  channel: CommsChannel;
  templateId: string;
  templateVersion: string;
  eventId: string;
  idempotencyKey: string;
  policyRef: string;
  deliveryDeadline: string;
}

/**
 * The JNN-R side of the shared communications gateway (R34, §14/§15). JNN-R hands the gateway a
 * transport command — a template, a purpose and opaque references — and NEVER a recipient address
 * or message body. The command is always stamped producer_product = JNN_R and tenant = the
 * authenticated actor's tenant, so one product's comms can never be emitted as another's. The
 * provider is NOT-CONNECTED in the sandbox: a command is accepted into the outbox with a receipt
 * but nothing is recorded as delivered that was not actually sent. Delivery is idempotent on the
 * caller's idempotency key within the tenant.
 */
@Injectable()
export class CommsService {
  constructor(@Inject(JNN_DEPS) private readonly deps: JnnDeps) {}

  async enqueue(actor: Actor, input: EnqueueCommsInput): Promise<CommsMessage> {
    requireCapability(actor, 'comms:send');
    const existing = await this.deps.repo.findCommsByIdempotencyKey(actor.tenantId, input.idempotencyKey);
    if (existing) return existing;

    const now = this.deps.clock().toISOString();
    const commandId = this.deps.newId('msg');
    // Build and validate the full shared command through the core contract. producer_product and
    // tenant_id are server-set from the authenticated actor — never from the request body.
    const command = {
      schema_version: 1 as const,
      command_id: commandId,
      producer_product: 'JNN_R' as const,
      tenant_id: actor.tenantId,
      recipient_ref: input.recipientRef,
      thread_id: input.threadId,
      purpose: input.purpose,
      channel: input.channel,
      template_id: input.templateId,
      template_version: input.templateVersion,
      event_id: input.eventId,
      idempotency_key: input.idempotencyKey,
      policy_ref: input.policyRef,
      subject_ref: input.subjectRef,
      delivery_deadline: input.deliveryDeadline,
      created_at: now,
    };
    try {
      validateSharedCommsCommand(command);
    } catch (e) {
      if (e instanceof ContractError) throw validation(`comms command rejected: ${e.message}`);
      throw e;
    }

    const result = await this.deps.comms.send({ commandId, newProviderRef: () => this.deps.newId('receipt') });
    if (!result.accepted) throw conflict('the communications gateway refused the command');

    const message: CommsMessage = {
      id: commandId,
      product: 'JNN_R',
      tenantId: actor.tenantId,
      commandId,
      threadId: input.threadId,
      subjectRef: input.subjectRef,
      recipientRef: input.recipientRef,
      purpose: input.purpose,
      channel: input.channel,
      templateId: input.templateId,
      templateVersion: input.templateVersion,
      eventId: input.eventId,
      idempotencyKey: input.idempotencyKey,
      policyRef: input.policyRef,
      deliveryDeadline: input.deliveryDeadline,
      // NOT-CONNECTED: no provider ref means queued, never "delivered".
      status: result.providerRef ? 'sent' : 'queued',
      providerRef: result.providerRef,
      createdAt: now,
      version: 1,
    };
    await this.deps.repo.createCommsMessage(message);
    await appendAudit(this.deps, { tenantId: actor.tenantId, actorId: actor.membershipId, action: 'comms.enqueued', subjectRef: message.id, detail: { purpose: input.purpose, channel: input.channel, connected: this.deps.comms.connected } });
    await appendOutbox(this.deps, { tenantId: actor.tenantId, type: 'CommsCommandAccepted.v1', aggregateId: message.id, aggregateVersion: 1, correlationId: input.eventId, data: {} });
    return message;
  }

  /** Record a provider delivery receipt (the gateway's callback). Carries only a status, never content. */
  async recordReceipt(actor: Actor, messageId: string, status: 'delivered' | 'failed'): Promise<CommsMessage> {
    requireCapability(actor, 'comms:send');
    const message = await this.deps.repo.getCommsMessage(messageId);
    if (!message || message.tenantId !== actor.tenantId) throw notFound('comms message not found');
    message.status = status;
    message.version += 1;
    await this.deps.repo.saveCommsMessage(message);
    await appendAudit(this.deps, { tenantId: actor.tenantId, actorId: actor.membershipId, action: 'comms.receipt', subjectRef: message.id, detail: { status } });
    return message;
  }

  async listForStaff(actor: Actor): Promise<CommsMessage[]> {
    requireCapability(actor, 'comms:send');
    return this.deps.repo.listCommsByTenant(actor.tenantId);
  }
}
