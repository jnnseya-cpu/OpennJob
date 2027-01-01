import type { Actor } from './auth';
import type { JnnDeps } from './deps';
import { idempotencyScopeKey, runIdempotent, sha256 } from './envelope';

/** Parse an If-Match / expected_version header into a number, or undefined when absent/blank. */
export function expectedVersion(ifMatch: string | undefined): number | undefined {
  if (ifMatch === undefined || ifMatch.trim() === '') return undefined;
  const n = Number(ifMatch.replace(/"/g, '').trim());
  return Number.isInteger(n) ? n : undefined;
}

/**
 * Run a mutating command under an optional Idempotency-Key (§6). With no key the command runs
 * once; with a key, a genuine retry returns the stored receipt and a conflicting body is a 409.
 * Scoped to the actor, route and tenant so one actor's key never collides with another's.
 */
export async function idempotent<T>(
  deps: JnnDeps,
  actor: Actor,
  route: string,
  idempotencyKey: string | undefined,
  body: unknown,
  produce: () => Promise<T>,
): Promise<T> {
  const scopeKey = idempotencyKey ? idempotencyScopeKey(actor.membershipId, route, actor.tenantId, idempotencyKey) : null;
  const { result } = await runIdempotent(
    deps.repo,
    scopeKey,
    sha256(body),
    async () => ({ statusCode: 201, response: await produce() }),
    deps.clock().toISOString(),
  );
  return result.response as T;
}
