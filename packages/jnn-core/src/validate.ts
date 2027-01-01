/**
 * Tiny, dependency-free validation helpers. These mirror the JSON-Schema constraints in the
 * shared-infrastructure contracts closely enough to accept every valid example and to reject the
 * same things the contracts' own negative tests reject. They are deliberately strict: an unknown
 * field is an error (the contracts are `additionalProperties: false`), because a surprise field is
 * how raw personal data or a forbidden instruction would slip in.
 */

/** A contract violation. `path` points at the offending field (dotted), so messages never carry a value. */
export class ContractError extends Error {
  constructor(
    readonly path: string,
    message: string,
  ) {
    super(path ? `${path}: ${message}` : message);
    this.name = 'ContractError';
  }
}

export function fail(path: string, message: string): never {
  throw new ContractError(path, message);
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function object(v: unknown, path: string): Record<string, unknown> {
  if (!isPlainObject(v)) fail(path, 'must be an object');
  return v;
}

/** Rejects any key not in `allowed` (the contracts forbid extra properties). */
export function onlyKeys(obj: Record<string, unknown>, allowed: readonly string[], path: string): void {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) fail(path ? `${path}.${k}` : k, 'is not an allowed field');
}

export function requireKeys(obj: Record<string, unknown>, keys: readonly string[], path: string): void {
  for (const k of keys) if (!(k in obj)) fail(path ? `${path}.${k}` : k, 'is required');
}

export interface StrOpts {
  min?: number;
  max?: number;
  pattern?: RegExp;
}

export function str(v: unknown, path: string, opts: StrOpts = {}): string {
  const { min = 1, max = Number.POSITIVE_INFINITY, pattern } = opts;
  if (typeof v !== 'string') fail(path, 'must be a string');
  if (v.length < min) fail(path, `must be at least ${min} character(s)`);
  if (v.length > max) fail(path, `must be at most ${max} character(s)`);
  if (pattern && !pattern.test(v)) fail(path, 'has an invalid format');
  return v;
}

export interface IntOpts {
  min?: number;
  max?: number;
}

export function int(v: unknown, path: string, opts: IntOpts = {}): number {
  const { min = Number.NEGATIVE_INFINITY, max = Number.POSITIVE_INFINITY } = opts;
  if (typeof v !== 'number' || !Number.isInteger(v)) fail(path, 'must be an integer');
  if (v < min) fail(path, `must be at least ${min}`);
  if (v > max) fail(path, `must be at most ${max}`);
  return v;
}

export function bool(v: unknown, path: string): boolean {
  if (typeof v !== 'boolean') fail(path, 'must be true or false');
  return v;
}

export function oneOf<T extends string>(v: unknown, values: readonly T[], path: string): T {
  if (typeof v !== 'string' || !(values as readonly string[]).includes(v)) fail(path, `must be one of: ${values.join(', ')}`);
  return v as T;
}

export function array(v: unknown, path: string, opts: { min?: number; max?: number } = {}): unknown[] {
  const { min = 0, max = Number.POSITIVE_INFINITY } = opts;
  if (!Array.isArray(v)) fail(path, 'must be an array');
  if (v.length < min) fail(path, `must have at least ${min} item(s)`);
  if (v.length > max) fail(path, `must have at most ${max} item(s)`);
  return v;
}

/** RFC3339 date-time with an explicit timezone, as the contracts' `format: date-time` fields require. */
export function dateTime(v: unknown, path: string): string {
  const s = str(v, path);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(s) || Number.isNaN(Date.parse(s))) fail(path, 'must be an RFC3339 date-time');
  return s;
}

/** Full-date (no time), as the bridge contract's `format: date` fields require. */
export function date(v: unknown, path: string): string {
  const s = str(v, path);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) fail(path, 'must be an ISO date (YYYY-MM-DD)');
  return s;
}

/** Identifier shapes used across the contracts. */
export const ID_LEADING_ALNUM = /^[A-Za-z0-9][A-Za-z0-9_:.\-]*$/;
export const ID_TOKEN = /^[A-Za-z0-9_:.\-]+$/;
export const SHA256_HEX = /^[a-f0-9]{64}$/;
