import { HttpException } from '@nestjs/common';

/**
 * JNN-R error envelope (§6 "common command hygiene"). Every mutating command returns a
 * consistent shape: code, optional field errors, retryable flag and correlation id. Internal
 * detail and PII are never placed in the message.
 *
 * Status map (§6):
 *   409 CONFLICT           same idempotency key, different body
 *   412 STALE_VERSION      If-Match / expected_version does not match current
 *   422 VALIDATION         well-formed but failed domain validation
 *   403 FORBIDDEN          scope-safe denial (actor lacks role/tenant/ownership)
 *   404 NOT_FOUND          scope-safe not found (indistinguishable from forbidden on purpose)
 *   429 RATE_LIMITED       back off and retry
 *   423 LOCKED             immutable / frozen resource
 */
export type ErrorCode =
  | 'CONFLICT'
  | 'STALE_VERSION'
  | 'VALIDATION'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'LOCKED'
  | 'DISABLED'
  | 'PRECONDITION';

const STATUS: Record<ErrorCode, number> = {
  CONFLICT: 409,
  STALE_VERSION: 412,
  VALIDATION: 422,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  RATE_LIMITED: 429,
  LOCKED: 423,
  DISABLED: 503,
  PRECONDITION: 409,
};

const RETRYABLE: Record<ErrorCode, boolean> = {
  CONFLICT: false,
  STALE_VERSION: false,
  VALIDATION: false,
  FORBIDDEN: false,
  NOT_FOUND: false,
  RATE_LIMITED: true,
  LOCKED: false,
  DISABLED: true,
  PRECONDITION: false,
};

export interface FieldError {
  field: string;
  message: string;
}

export class JnnError extends HttpException {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string, fieldErrors: FieldError[] = []) {
    super(
      {
        statusCode: STATUS[code],
        code,
        message,
        field_errors: fieldErrors,
        retryable: RETRYABLE[code],
      },
      STATUS[code],
    );
    this.code = code;
  }
}

export const forbidden = (message = 'Not permitted for this actor or scope'): JnnError => new JnnError('FORBIDDEN', message);
export const notFound = (message = 'Not found'): JnnError => new JnnError('NOT_FOUND', message);
export const validation = (message: string, fieldErrors: FieldError[] = []): JnnError => new JnnError('VALIDATION', message, fieldErrors);
export const staleVersion = (message = 'Resource version has changed; refetch and retry'): JnnError => new JnnError('STALE_VERSION', message);
export const conflict = (message = 'Idempotency key already used with a different request'): JnnError => new JnnError('CONFLICT', message);
export const locked = (message = 'Resource is frozen and cannot be changed'): JnnError => new JnnError('LOCKED', message);
export const disabled = (message = 'This capability is not connected in this environment'): JnnError => new JnnError('DISABLED', message);
