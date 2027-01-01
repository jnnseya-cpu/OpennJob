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

// ---- R02: CRM, requisitions, quotes, rubrics, adverts ----

const SECTIONS = ['CV', 'APPLICATION', 'COMPETENCY', 'BEHAVIOUR'] as const;
const PAY_BASES = ['hourly', 'daily', 'annual', 'unspecified'] as const;
const CREDIT = ['ok', 'hold', 'unknown'] as const;
const currency = z.string().trim().regex(/^[A-Z]{3}$/, 'must be an ISO 4217 currency code');
const isoDateTime = z
  .string()
  .trim()
  .refine((v) => !Number.isNaN(Date.parse(v)), 'must be a valid date/time');

export const createProspectSchema = z
  .object({
    legalName: text(200),
    knownAliases: z.array(text(200)).max(20).default([]),
    sourceBasis: text(500),
  })
  .strict();

export const createClientSchema = z
  .object({
    legalName: text(200),
    prospectId: optionalText(128),
    creditStatus: z.enum(CREDIT).optional(),
  })
  .strict();

export const createMandateSchema = z.object({ scope: text(500) }).strict();

const advertisedRateSchema = z
  .object({
    min: z.number().nonnegative(),
    max: z.number().nonnegative(),
    currency,
    period: z.enum(PAY_BASES),
  })
  .strict();

export const createRequisitionSchema = z
  .object({
    clientId: text(128),
    roleTitle: text(200),
    hours: text(100),
    startDate: optionalText(40),
    endDate: optionalText(40),
    requirements: z.array(text(500)).max(50).default([]),
    payBasis: z.enum(PAY_BASES),
    advertisedRate: advertisedRateSchema.optional(),
    source: text(200),
  })
  .strict();

export const createQuoteSchema = z
  .object({ route: text(200), rateInputs: text(500), externalQuoteReference: optionalText(200) })
  .strict();

export const approveQuoteSchema = z.object({ approvedRate: advertisedRateSchema, validUntil: isoDateTime }).strict();

export const createRubricSchema = z
  .object({
    purpose: text(500),
    sections: z
      .array(z.object({ section: z.enum(SECTIONS), weight: z.number().int().min(0).max(100) }).strict())
      .length(4),
    criteria: z
      .array(
        z
          .object({
            criterion_id: text(128),
            section: z.enum(SECTIONS),
            text: text(500),
            weight: z.number().int().min(0).max(100),
          })
          .strict(),
      )
      .min(1)
      .max(200),
  })
  .strict();

export const createAdSchema = z.object({ locale: text(20), text: text(5000), rubricVersionId: optionalText(128) }).strict();
export const attachMandateSchema = z.object({ mandateId: text(128) }).strict();
export const setCreditSchema = z.object({ creditStatus: z.enum(CREDIT) }).strict();

// ---- R03: publishing, public board, applications ----

export const publishJobSchema = z
  .object({
    summary: text(2000),
    location: text(200),
    contractType: text(100),
    channels: z.array(text(60)).max(10).default([]),
  })
  .strict();

export const closeJobSchema = z.object({ reason: text(500) }).strict();

export const applySchema = z
  .object({
    intakeMode: z.enum(['full', 'assisted_manual']).default('full'),
    acceptTerms: z.literal(true),
    accessibilitySupport: z.boolean().optional(),
  })
  .strict();
