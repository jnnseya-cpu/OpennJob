import type { Actor } from './auth';
import { forbidden, notFound } from './errors';
import { roleHasCapability, type Capability } from './rbac';

/** Coarse RBAC assertion used at the top of a service method. */
export function requireCapability(actor: Actor, capability: Capability): void {
  if (!roleHasCapability(actor.role, capability)) throw forbidden();
}

/**
 * ABAC tenant scope: a record belongs to the actor's tenant or it does not exist as far as this
 * actor is concerned. A cross-tenant hit returns the SAME 404 as a genuine miss, so nothing
 * leaks that the record exists in another tenant (scope-safe, R-T19). Returns the record
 * narrowed to non-undefined, or throws NOT_FOUND.
 */
export function requireSameTenant<T extends { tenantId: string }>(actor: Actor, record: T | undefined): T {
  if (!record || record.tenantId !== actor.tenantId) throw notFound();
  return record;
}
