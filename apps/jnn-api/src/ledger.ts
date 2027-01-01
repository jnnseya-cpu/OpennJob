import type { JnnDeps } from './deps';
import type { AuditEntry, OutboxEvent } from './types';

/**
 * Append an audit entry. Audit carries opaque ids, an action verb and a small bag of opaque
 * fields only — never personal data (annex §8, CLAUDE.md rule 6). Every consequential action
 * records who did it, to what, and when.
 */
export function appendAudit(
  deps: JnnDeps,
  input: {
    tenantId: string | null;
    actorId: string | null;
    action: string;
    subjectRef?: string | null;
    detail?: Record<string, string | number | boolean | null>;
  },
): Promise<void> {
  const entry: AuditEntry = {
    id: deps.newId('aud'),
    tenantId: input.tenantId,
    actorId: input.actorId,
    action: input.action,
    subjectRef: input.subjectRef ?? null,
    detail: input.detail ?? {},
    at: deps.clock().toISOString(),
  };
  return deps.repo.appendAudit(entry);
}

/**
 * Append a transactional-outbox event (§6, §14.6). Data carries opaque ids and counters only —
 * no raw CV, application answers, test responses, private notes or protected data. A relay
 * would deliver it at-least-once to the common comms gateway / event bus; here it is recorded.
 */
export function appendOutbox(
  deps: JnnDeps,
  input: {
    tenantId: string;
    type: string;
    aggregateId: string;
    aggregateVersion: number;
    correlationId: string;
    causationId?: string | null;
    data?: Record<string, string | number | boolean | null>;
  },
): Promise<void> {
  const event: OutboxEvent = {
    id: deps.newId('evt'),
    tenantId: input.tenantId,
    type: input.type,
    aggregateId: input.aggregateId,
    aggregateVersion: input.aggregateVersion,
    occurredAt: deps.clock().toISOString(),
    correlationId: input.correlationId,
    causationId: input.causationId ?? null,
    data: input.data ?? {},
    deliveredAt: null,
  };
  return deps.repo.appendOutbox(event);
}
