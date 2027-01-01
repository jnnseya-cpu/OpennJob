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
    workMode: z.enum(['ONSITE', 'HYBRID', 'REMOTE']),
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

// ---- R04: Test Studio, delivery, marking ----

export const ITEM_TYPES = ['OBJECTIVE_SINGLE', 'OBJECTIVE_MULTI', 'NUMERIC', 'SHORT_TEXT', 'WORK_SAMPLE', 'SCENARIO_SJT', 'BEHAVIOURAL_STAR', 'MANUAL_OBSERVATION'] as const;
export const CRITERION_STATUSES = ['ASSESSED', 'UNKNOWN', 'NEEDS_VERIFICATION', 'PENDING_MARK', 'ALTERNATIVE_PENDING'] as const;

const idText = text(128);
const sourceRef = z.object({ revision_id: idText, locator: text(256) }).strict();

export const createItemSchema = z
  .object({
    criterionId: idText,
    type: z.enum(ITEM_TYPES),
    prompt: text(4000),
    options: z.array(z.object({ id: idText, label: text(500) }).strict()).max(20).default([]),
    correctOptionIds: z.array(idText).max(20).optional(),
    numericValue: z.number().optional(),
    numericTolerance: z.number().min(0).optional(),
    anchors: z.array(text(1000)).max(5).default([]),
    equivalenceGroup: optionalText(128),
    accessibleVariantOf: optionalText(128),
  })
  .strict();

export const createFormSchema = z
  .object({
    itemIds: z.array(idText).min(1).max(100),
    durationMinutes: z.number().int().min(1).max(600).optional(),
    attemptLimit: z.number().int().min(1).max(10).default(1),
    allowResume: z.boolean().default(true),
    accommodationsNote: optionalText(1000),
  })
  .strict();

export const assignTestSchema = z.object({ formVersionId: idText, dueAt: isoDateTime.optional(), accommodationCaseId: optionalText(128) }).strict();

export const saveResponseSchema = z.object({ itemId: idText, value: z.string().max(10000) }).strict();

export const moderateMarkSchema = z
  .object({
    criterionId: idText,
    status: z.enum(CRITERION_STATUSES),
    band: z.number().int().min(0).max(4).nullable().optional(),
    reason: text(2000),
    sourceRefs: z.array(sourceRef).max(20).optional(),
  })
  .strict();

// ---- R05: composite assessment, review decisions, interviews ----

export const REVIEW_DECISIONS = ['HUMAN_INTERVIEW_APPROVED', 'HUMAN_FOLLOWUP', 'HUMAN_NOT_PROGRESSED', 'HUMAN_WAITLIST', 'CONDITIONAL_OFFER'] as const;

export const advanceStageSchema = z.object({ to: text(64) }).strict();

export const decideSchema = z
  .object({
    decision: z.enum(REVIEW_DECISIONS),
    reason: text(2000),
    packetId: idText,
    packetInputHash: text(128),
    expectedVersion: z.number().int().min(0),
  })
  .strict();

export const scheduleInterviewSchema = z
  .object({
    kind: z.enum(['internal_recruiter', 'client', 'technical']).default('internal_recruiter'),
    slot: text(200),
    participants: z.array(text(200)).max(20).default([]),
  })
  .strict();

// ---- R06/R07: offers, placement handoff, assignment ----

export const EMPLOYMENT_ROUTES = ['DIRECT_PAYE_SUPPLY', 'UMBRELLA_EMPLOYMENT_SUPPLY', 'DIRECT_EMPLOYMENT_INTERNAL', 'EXTERNAL_DIRECT_HIRE'] as const;
export const HANDOFF_BLOCKERS = ['LEGAL_ROUTE_REVIEW', 'EMPLOYER_REVIEW', 'QUOTE_EXPIRED', 'COMPLIANCE_REVIEW', 'CONTRACT_REVIEW', 'CREDIT_REVIEW', 'KID_REVIEW', 'PLACEMENT_CONFLICT', 'DOCUMENT_REVIEW', 'INTEGRATION_RECONCILIATION'] as const;

export const extendOfferSchema = z
  .object({
    route: z.enum(EMPLOYMENT_ROUTES),
    quoteId: idText,
    startDate: text(40),
    kidRef: text(128),
    rateNote: text(500),
  })
  .strict();

export const handoffSchema = z.object({ channel: z.enum(['manual', 'veryx_bridge']).default('manual') }).strict();

export const readinessSchema = z
  .object({
    accepted: z.boolean(),
    readiness: z.enum(['PENDING_CHECKS', 'READY_TO_START']).optional(),
    blockers: z.array(z.enum(HANDOFF_BLOCKERS)).max(15).optional(),
  })
  .strict();

export const confirmStartSchema = z.object({ effectiveDate: text(40) }).strict();

export const assignmentTransitionSchema = z.object({ to: z.enum(['END', 'AVAILABLE_FOR_REDEPLOY']) }).strict();

// ---- R34: shared comms gateway; privacy/DSAR; assessment challenges ----

const COMMS_PURPOSE = [
  'ACCOUNT_VERIFICATION', 'ACCOUNT_RECOVERY', 'APPLICATION_RECEIPT', 'TEST_INVITE', 'TEST_REMINDER',
  'INTERVIEW_INVITE', 'APPROVED_OUTCOME', 'OFFER_NOTICE', 'PLACEMENT_STATUS', 'SERVICE_SUPPORT', 'JOB_ALERT_MARKETING',
] as const;
const COMMS_CHANNEL = ['EMAIL', 'SMS', 'IN_APP', 'WHATSAPP_BUSINESS'] as const;

export const sendCommsSchema = z
  .object({
    recipientRef: idText,
    threadId: idText,
    subjectRef: idText,
    purpose: z.enum(COMMS_PURPOSE),
    channel: z.enum(COMMS_CHANNEL),
    templateId: idText,
    templateVersion: idText,
    eventId: idText,
    idempotencyKey: idText,
    policyRef: idText,
    deliveryDeadline: isoDateTime,
  })
  .strict();

export const commsReceiptSchema = z.object({ status: z.enum(['delivered', 'failed']) }).strict();

export const privacyRequestSchema = z.object({ type: z.enum(['ACCESS', 'ERASURE']) }).strict();
export const privacyResolveSchema = z
  .object({ legalHold: z.boolean(), scope: text(500), note: text(1000) })
  .strict();

export const raiseChallengeSchema = z.object({ criterionRef: text(128), detail: text(2000) }).strict();
export const reviewChallengeSchema = z.object({ note: text(1000) }).strict();

// ---- §17: local 30-mile policy ----

const coordinate = z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) }).strict();
const decimalMetres = z.string().trim().regex(/^[0-9]+(\.[0-9]+)?$/, 'must be a non-negative decimal');

export const createBaseVersionSchema = z
  .object({
    employerRef: idText,
    baseType: z.enum(['SITE', 'OFFICE', 'HYBRID', 'REMOTE', 'MOBILE']),
    publicArea: text(120),
    coordinatesRef: optionalText(80),
    precisionMetres: decimalMetres.optional(),
    workPattern: text(200),
    primaryBase: z.boolean(),
    effectiveFrom: isoDateTime,
  })
  .strict();

export const approveLocalPolicySchema = z
  .object({
    routes: z
      .array(z.enum(['TEMP_DIRECT_PAYE', 'TEMP_UMBRELLA', 'PERMANENT_EXTERNAL_INTRODUCTION', 'FIXED_TERM_EXTERNAL_DIRECT_HIRE', 'PERMANENT_INTERNAL_GROUP_HIRE', 'TEMP_TO_PERM_CONVERSION']))
      .min(1)
      .max(6),
    legalBasis: text(1000),
    proportionalityNote: text(1000),
  })
  .strict();

export const localClaimSchema = z
  .object({ postcodeRef: idText, intent: z.enum(['CURRENT_BASE', 'RELOCATING']), confirmed: z.boolean() })
  .strict();

export const computeLocalCaseSchema = z
  .object({
    distanceMetres: decimalMetres.optional(),
    uncertaintyMetres: decimalMetres.optional(),
    baseCoord: coordinate.optional(),
    candidateCoord: coordinate.optional(),
    uncertaintyBandMetres: decimalMetres.optional(),
  })
  .strict();

export const localDecisionSchema = z
  .object({
    status: z.enum(['VERIFIED_IN_RADIUS', 'VERIFIED_OUTSIDE_RADIUS', 'LEGAL_ADJUSTMENT_APPROVED', 'RELOCATION_PENDING', 'REVIEW_REQUIRED']),
    evidenceRef: optionalText(80),
    reason: text(1000),
  })
  .strict();

// ---- §18: assessment integrity ----

const INTEGRITY_EVENT = [
  'ATTEMPT_STARTED', 'ATTEMPT_SUBMITTED', 'SESSION_REPLAY_FLAG', 'VARIANT_EXPOSURE_FLAG', 'RESPONSE_VERSION_FLAG',
  'DISCLOSED_PASTE_BLOCK_EVENT', 'DISCLOSED_VISIBILITY_EVENT', 'CANDIDATE_CLARIFICATION_REQUESTED',
  'ALTERNATE_ATTEMPT_PENDING', 'HUMAN_REVIEW_REQUESTED', 'PROTOCOL_COMPLETE_REVIEWED',
] as const;

export const approveIntegrityPolicySchema = z
  .object({
    blueprintRef: idText,
    mode: z.enum(['SELF_ADMINISTERED_INDEPENDENT', 'SELF_ADMINISTERED_AUTHENTICITY_SEQUENCE', 'ACCESSIBLE_EQUIVALENT', 'LATER_HUMAN_INTERVIEW_VALIDATION']),
    instructions: text(2000),
    permittedAids: text(1000),
    requiredVerification: z.boolean(),
    reasonableAdjustments: text(1000),
  })
  .strict();

export const openIntegrityCaseSchema = z.object({ attemptRef: idText }).strict();
export const integrityEventSchema = z.object({ eventType: z.enum(INTEGRITY_EVENT), evidenceRef: z.string().trim().max(80).regex(/^[A-Za-z0-9_-]+$/).optional() }).strict();
export const integrityReviewSchema = z
  .object({
    status: z.enum(['PROTOCOL_COMPLETE_REVIEWED', 'APPROVED_EQUIVALENT_REVIEWED', 'NOT_VERIFIED_WITH_REASON']),
    reason: text(1000),
    claimantExplanation: optionalText(2000),
  })
  .strict();
export const authenticitySchema = z.object({ freshItemVersion: idText, responseRef: idText, expiresAt: isoDateTime }).strict();

// ---- §16: permanent / fixed-term / internal recruitment ----

const pence = z.number().int().min(0).max(1_000_000_000);
const bps = z.number().int().min(0).max(10000);

export const approveRouteSchema = z
  .object({
    route: z.enum(['TEMP_DIRECT_PAYE', 'TEMP_UMBRELLA', 'PERMANENT_EXTERNAL_INTRODUCTION', 'FIXED_TERM_EXTERNAL_DIRECT_HIRE', 'PERMANENT_INTERNAL_GROUP_HIRE', 'TEMP_TO_PERM_CONVERSION']),
    employingEntityRef: idText,
    salaryPence: pence.nullable(),
    currency: z.string().trim().length(3),
    feeBps: bps.nullable(),
  })
  .strict();

export const approveBlueprintV2Schema = z
  .object({
    sections: z.array(z.object({ section: z.enum(['CV', 'APPLICATION', 'COMPETENCY', 'BEHAVIOUR', 'TECHNICAL']), weight: z.number().int().min(0).max(100) })).length(5),
    responsibilitiesRef: idText,
  })
  .strict();

export const extendPermanentOfferSchema = z
  .object({ salaryPence: pence.refine((n) => n > 0, 'salary must be positive'), currency: z.string().trim().length(3), startDate: isoDateTime, probationMonths: z.number().int().min(0).max(24) })
  .strict();

export const respondPermanentOfferSchema = z.object({ accept: z.boolean() }).strict();
export const employerDecisionSchema = z.object({ accepted: z.boolean() }).strict();
export const permanentStartSchema = z.object({ startDate: isoDateTime }).strict();
export const proposeFeeSchema = z.object({ feeBps: bps.optional(), vatBps: bps, trigger: z.enum(['ON_SIGNATURE', 'ON_MILESTONE', 'ON_CONFIRMED_START']) }).strict();
export const recordInvoiceSchema = z.object({ invoiceRef: idText }).strict();
export const guaranteeCreditSchema = z.object({ rebateBps: bps, reason: text(1000) }).strict();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be an ISO date yyyy-mm-dd');
export const transferAssessSchema = z.object({ firstStartDate: isoDate, lastWorkedDate: isoDate, longestGapDays: z.number().int().min(0).max(3650).optional() }).strict();

// ---- §19: work arrangement, discovery, saved items ----

const nullableRef = z.string().trim().max(80).regex(/^[A-Za-z0-9_-]{1,80}$/).nullable();
export const draftWorkArrangementSchema = z
  .object({
    workArrangement: z.enum(['ONSITE', 'HYBRID', 'REMOTE']),
    baseRef: nullableRef,
    basePurpose: z.enum(['ATTENDANCE', 'ORGANISATIONAL', 'NONE_APPROVED_ALTERNATIVE']),
    publicAreaToken: z.string().trim().max(80).regex(/^[A-Za-z0-9_-]{1,80}$/).nullable(),
    baseLat: z.number().min(-90).max(90).nullable(),
    baseLon: z.number().min(-180).max(180).nullable(),
    remoteTerritory: z.string().trim().max(80).nullable(),
    attendanceCadence: z.enum(['REGULAR_ONSITE', 'HYBRID_AGREED', 'NO_ROUTINE_ATTENDANCE', 'OCCASIONAL_AGREED']),
    legallyApprovedLocalPolicy: z.enum(['REQUIRED_30_MILE', 'REVIEW_REQUIRED', 'APPROVED_LAWFUL_ALTERNATIVE', 'NOT_JNN_POLICY']),
    approvedReviewRef: idText,
  })
  .strict();

export const publishProjectionSchema = z.object({ sector: z.string().trim().min(1).max(80).regex(/^[A-Za-z0-9_-]{1,80}$/) }).strict();
export const saveJobSchema = z.object({ jobId: idText }).strict();
export const createAlertSchema = z.object({ savedSearchId: idText, channel: z.enum(['EMAIL', 'SMS']), frequency: z.enum(['INSTANT', 'DAILY', 'WEEKLY', 'PAUSED']) }).strict();
