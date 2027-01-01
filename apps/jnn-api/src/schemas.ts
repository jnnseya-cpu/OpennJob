import { BadRequestException, Injectable } from '@nestjs/common';
import type { PipeTransform } from '@nestjs/common';
import { z } from 'zod';

/** Validates a request body/query against a zod schema; replies 400 with the list of problems. */
@Injectable()
export class ZodPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: z.ZodType<T, unknown>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'VALIDATION',
        message: 'Validation failed',
        field_errors: result.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
        retryable: false,
      });
    }
    return result.data;
  }
}

export const text = (max: number): z.ZodType<string> => z.string().trim().min(1).max(max);
export const optionalText = (max: number): z.ZodType<string | undefined> =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : undefined));

/** A loose e-mail shape, used only to key the shared account; JNN-R never stores it in clear. */
const email = z.string().trim().toLowerCase().min(3).max(320).email();

export const signInSchema = z.object({ email, secret: z.string().min(1).max(512) }).strict();
export type SignInBody = z.infer<typeof signInSchema>;

export const selectMembershipSchema = z.object({ membershipId: text(128) }).strict();

export const provisionCandidateSchema = z
  .object({
    tenantId: text(128),
    acceptTerms: z.literal(true),
  })
  .strict();
export type ProvisionCandidateBody = z.infer<typeof provisionCandidateSchema>;

export const redeemInvitationSchema = z.object({ token: text(512) }).strict();

export const mfaVerifySchema = z.object({ code: z.string().regex(/^\d{6}$/, 'must be a 6-digit code') }).strict();
