import { createHash } from 'node:crypto';
import { conflict, staleVersion } from './errors';
import type { JnnRepository } from './repository';
import type { IdempotencyRecord } from './types';

/** Stable hash of any JSON-serialisable value, for body fingerprints and frozen-revision hashes. */
export function sha256(value: unknown): string {
  const text = typeof value === 'string' ? value : stableStringify(value);
  return createHash('sha256').update(text).digest('hex');
}

/** Deterministic JSON: object keys sorted, so the same logical body always hashes the same. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

export function idempotencyScopeKey(actorOrService: string, route: string, tenantId: string, key: string): string {
  return [actorOrService, route, tenantId, key].join('|');
}

export interface Produced {
  statusCode: number;
  response: unknown;
}

/**
 * Runs a mutating command under an idempotency key (§6). A genuine retry (same key, same body)
 * returns the stored receipt unchanged; a replay with a different body is a 409. When no key is
 * supplied the command simply runs (non-idempotent path), which callers use only for safe reads.
 */
export async function runIdempotent(
  repo: JnnRepository,
  scopeKey: string | null,
  bodyHash: string,
  produce: () => Promise<Produced>,
  now: string,
): Promise<{ result: Produced; replayed: boolean }> {
  if (scopeKey === null) {
    return { result: await produce(), replayed: false };
  }
  const existing = await repo.getIdempotency(scopeKey);
  if (existing) {
    if (existing.bodyHash !== bodyHash) throw conflict();
    return { result: { statusCode: existing.statusCode, response: JSON.parse(existing.responseJson) as unknown }, replayed: true };
  }
  const result = await produce();
  const record: IdempotencyRecord = {
    scopeKey,
    bodyHash,
    responseJson: JSON.stringify(result.response),
    statusCode: result.statusCode,
    createdAt: now,
  };
  await repo.putIdempotency(record);
  return { result, replayed: false };
}

/**
 * Optimistic concurrency (§6: "versioned writes require If-Match/expectedVersion"). When the
 * caller states an expected version it must match the current one, else 412. When the caller
 * states nothing, the write proceeds (first-writer paths that do not need a guard).
 */
export function assertVersion(currentVersion: number, expectedVersion: number | undefined): void {
  if (expectedVersion !== undefined && expectedVersion !== currentVersion) throw staleVersion();
}
