import { BadRequestException, Injectable } from '@nestjs/common';
import type { PipeTransform } from '@nestjs/common';
import { z } from 'zod';
import { CREDENTIAL_IDS, NOTIFICATION_CATALOGUE, PACK_IDS, REGION_IDS, WORK_RIGHTS_BASES, cityCountry, isoDateToUtcDay, normaliseCountryCode, normaliseLanguage } from '@opennjob/core';

/** Validates a request body/query against a zod schema; replies 400 with the list of problems. */
@Injectable()
export class ZodPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: z.ZodType<T, unknown>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Validation failed',
        issues: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    return result.data;
  }
}

const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) =>
  z.string().trim().max(max).optional().transform((v) => (v ? v : undefined));
const isoDate = z.string().refine((v) => isoDateToUtcDay(v) !== undefined, 'must be a real date in YYYY-MM-DD format');

/** A small raster image as a base64 data: URL (png, jpeg or webp), at most `max` characters. */
const imageDataUrl = (max: number) =>
  z.string().trim().max(max).regex(/^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/]+=*$/, 'must be a PNG, JPEG or WebP image')
    .optional()
    .transform((v) => (v ? v : undefined));

const unique = <T>(values: T[]): T[] => [...new Set(values)];

/** ISO 3166-1 alpha-2, any case in, upper case out. Checked against the full list in packages/core/src/geo.ts. */
const countryCode = z
  .string()
  .trim()
  .refine((v) => normaliseCountryCode(v) !== undefined, 'must be an ISO 3166-1 alpha-2 country code, for example GB or CD')
  .transform((v) => normaliseCountryCode(v) as string);

const languageName = z
  .string()
  .trim()
  .refine((v) => normaliseLanguage(v) !== undefined, 'must be one of: English, French, Lingala, Swahili, Arabic, German, Spanish, Portuguese')
  .transform((v) => normaliseLanguage(v) as string);

/**
 * Candidate preferences. Every list may be empty, and empty means "no restriction":
 * if nothing is selected, everything is available.
 * A city must be one OpennJob knows the country of, or be written "City, CC" (e.g. "Lille, FR"),
 * because a city only narrows the country it belongs to.
 */
export const preferencesSchema = z
  .object({
    languages: z.array(languageName).max(20).default([]).transform(unique),
    countries: z.array(countryCode).max(249).default([]).transform(unique),
    cities: z
      .array(text(100).refine((v) => cityCountry(v) !== undefined, 'unknown city: write it with its country code, for example "Lille, FR"'))
      .max(100)
      .default([])
      .transform(unique),
    searchTypes: z.array(z.enum(['uk-permanent', 'uk-contract', 'international'])).max(3).optional().transform((v) => (v ? unique(v) : undefined)),
    // Job titles to search for; used instead of the titles read from the CV when given.
    searchTitles: z.array(text(80)).max(12).optional().transform((v) => (v?.length ? unique(v) : undefined)),
    // The person's own bar: the agent prepares only matches at or above this (never below the platform's threshold).
    minScore: z.number().int().min(50).max(100).optional(),
    // Companies searched for by name on the job-search APIs, on top of the CV's titles.
    targetEmployers: z.array(text(80)).max(60).optional().transform((v) => (v?.length ? unique(v) : undefined)),
    // The interview rate the person aims for: the automatic bar rises toward it as outcomes come in.
    targetInterviewRate: z.number().int().min(5).max(100).optional(),
    // The person's industries (pack ids). Empty or absent: OpennJob auto-detects them from the CV.
    industries: z.array(z.enum(PACK_IDS as [string, ...string[]])).max(PACK_IDS.length).optional().transform((v) => (v?.length ? unique(v) : undefined)),
  })
  .strict();

export const profileSchema = z
  .object({
    firstName: text(100),
    lastName: text(100),
    email: z.string().trim().email().max(254),
    phone: z.string().trim().regex(/^[+()\d][\d\s()-]{6,24}$/, 'must be a phone number'),
    addressLine1: text(200),
    addressLine2: optionalText(200),
    city: text(100),
    postcode: text(12),
    cvText: z.string().trim().min(20, 'CV text is too short').max(50_000),
    preferences: preferencesSchema.optional(),
    // The person's own photo and cover image, as a small data: URL. Resized by the browser before
    // upload; capped here so the whole profile stays inside the request body limit.
    avatar: imageDataUrl(50_000),
    cover: imageDataUrl(100_000),
  })
  .strict();

export const passportSchema = z
  .object({
    // Format is deliberately loose: OpennJob stores what the user typed and does not verify it with the NMC.
    nmcPin: z.string().trim().regex(/^[A-Za-z0-9]{6,10}$/, 'must be 6 to 10 letters and digits').optional(),
    // Credential id -> what the user typed. Ids come from the pack registry (prof, sc, cdm, pm, cscs,
    // smsts, pts, lang, rtw, pin, dbs). Free text: OpennJob stores it and verifies none of it.
    credentials: z
      .record(z.string(), z.string().trim().min(1).max(200))
      .refine((v) => Object.keys(v).every((k) => CREDENTIAL_IDS.includes(k)), `credential ids must be among: ${CREDENTIAL_IDS.join(', ')}`)
      .optional(),
    dbs: z
      .object({
        certificateNumber: z.string().trim().regex(/^\d{12}$/, 'must be 12 digits').optional(),
        issueDate: isoDate.optional(),
        onUpdateService: z.boolean().optional(),
      })
      .strict()
      .optional(),
    rightToWorkConfirmed: z.boolean(),
    // OD-5: right to work and sponsorship per country, resting on a document the person holds.
    // `confirmed: true` is the person's confirmation; the API stamps the time (confirmedAt).
    workRights: z
      .array(
        z
          .object({
            country: z.string().refine((v) => normaliseCountryCode(v) !== undefined, 'must be an ISO 3166-1 alpha-2 country code').transform((v) => normaliseCountryCode(v) as string),
            rightToWork: z.boolean(),
            requiresSponsorship: z.boolean(),
            basis: z.enum(WORK_RIGHTS_BASES),
            documentExpires: isoDate.optional(),
            confirmed: z.literal(true, { error: 'tick to confirm these answers are true and you hold this document' }),
          })
          .strict(),
      )
      .max(10)
      .refine((rows) => new Set(rows.map((r) => r.country)).size === rows.length, 'one record per country')
      .optional(),
    training: z
      .array(z.object({ name: text(120), completedOn: isoDate.optional(), expiresOn: isoDate.optional() }).strict())
      .max(50)
      .default([]),
    referees: z
      .array(
        z
          .object({
            name: text(120),
            relationship: text(120),
            organisation: text(160),
            email: z.string().trim().email().max(254),
            phone: z.string().trim().regex(/^[+()\d][\d\s()-]{6,24}$/, 'must be a phone number'),
          })
          .strict(),
      )
      .max(3)
      .default([]),
  })
  .strict();

export const createApplicationSchema = z
  .object({ jobId: text(200), mode: z.enum(['review', 'hybrid', 'auto']).default('hybrid') })
  .strict();

export const confirmApplicationSchema = z
  .object({ confirmedFields: z.array(text(200)).min(1).max(200) })
  .strict();

/** The user's own edit of a drafted statement. Same upper bound as an LLM draft could reach, with room to spare. */
export const statementSchema = z.object({ statement: z.string().trim().min(1).max(20_000) }).strict();

const notificationKey = z.string().trim().max(80).refine((k) => NOTIFICATION_CATALOGUE.some((e) => e.key === k), 'unknown notification event');

export const notificationPreferencesSchema = z
  .object({ email: z.boolean(), sms: z.boolean(), push: z.boolean(), whatsapp: z.boolean(), muted: z.array(notificationKey).max(200).default([]).transform(unique) })
  .strict();

export const markReadSchema = z.object({ ids: z.array(text(200)).min(1).max(500).optional() }).strict();

export const notificationTestSchema = z.object({ event: notificationKey.default('account.test') }).strict();

export const notificationPreviewSchema = z.object({ event: notificationKey }).strict();

export const interviewFeedbackSchema = z
  .object({ questionId: text(80).optional(), question: text(500).optional(), answer: z.string().trim().min(1).max(8000) })
  .strict()
  .refine((v) => Boolean(v.questionId) !== Boolean(v.question), 'provide exactly one of questionId or question');

export const applicationInterviewFeedbackSchema = z
  .object({ questionId: z.string().regex(/^doc-\d{1,2}$/), answer: z.string().trim().min(1).max(8000) })
  .strict();

export const minScoreSchema = z
  .union([z.undefined(), z.string().regex(/^\d{1,3}$/, 'min must be a whole number from 0 to 100')])
  .transform((v) => (v === undefined ? 0 : Number(v)))
  .refine((n) => n >= 0 && n <= 100, 'min must be a whole number from 0 to 100');

const packId = z.enum(PACK_IDS as [string, ...string[]]);

export const questionQuerySchema = z
  .object({
    role: z.enum(['nurse', 'hca', 'support-worker']).optional(),
    category: z.enum(['values', 'clinical']).optional(),
    pack: packId.optional(),
  })
  .strict();

/** Optional filters on GET /jobs/matches. `min` is validated separately. */
export const matchFilterSchema = z
  .object({
    min: z.unknown().optional(),
    pack: packId.optional(),
    region: z.enum(REGION_IDS as [string, ...string[]]).optional(),
    country: countryCode.optional(),
  })
  .strict();

export const agentRunSchema = z.object({ mode: z.enum(['review', 'hybrid', 'auto']).default('hybrid') }).strict();

const criterionSchema = z
  .object({ label: text(120), essential: z.boolean(), keywords: z.array(text(60)).min(1).max(8) })
  .strict();

/**
 * An employer posting a job. OPTIONAL: OpennJob finds jobs itself and nothing depends on
 * this route. `criteria` may be left out, in which case they are read from the description.
 */
export const employerJobSchema = z
  .object({
    title: text(200),
    employer: text(200),
    description: z.string().trim().min(20, 'description is too short').max(20_000),
    country: countryCode,
    city: text(100),
    applyUrl: z.string().trim().url().max(2000).refine((v) => /^https?:\/\//i.test(v), 'must be an http(s) URL'),
    language: z.enum(['en', 'fr']).optional(),
    pack: packId.optional(),
    requiredCredential: z.string().trim().refine((v) => CREDENTIAL_IDS.includes(v), `must be among: ${CREDENTIAL_IDS.join(', ')}`).optional(),
    criteria: z.array(criterionSchema).max(15).optional(),
    salaryMin: z.number().nonnegative().optional(),
    salaryMax: z.number().nonnegative().optional(),
    employmentType: optionalText(60),
  })
  .strict();

const accountEmail = z.string().trim().toLowerCase().email().max(254);
const version = z.string().trim().min(1).max(40);

/**
 * Registration. The password's rules (length and so on) are checked in auth.ts so the
 * reply can name each problem; here it only has to be a string of a sane size.
 * `acceptedTermsVersion` and `acceptedPrivacyVersion` are required: there is no account
 * without recorded consent.
 */
export const registerSchema = z
  .object({ email: accountEmail, password: z.string().min(1).max(1000), acceptedTermsVersion: version, acceptedPrivacyVersion: version })
  .strict();

export const loginSchema = z.object({ email: accountEmail, password: z.string().min(1).max(1000), remember: z.boolean().optional() }).strict();

/** "Keep me signed in": the refresh token issued at sign-in (base64url, 43 characters). */
export const refreshSchema = z.object({ refreshToken: z.string().trim().regex(/^[A-Za-z0-9_-]{32,128}$/, 'not a valid session') }).strict();
export type RefreshInput = z.infer<typeof refreshSchema>;

export const deleteAccountSchema = z.object({ password: z.string().min(1).max(1000) }).strict();

/** Change the password while signed in: the current one, and the new one. */
export const changePasswordSchema = z.object({ currentPassword: z.string().min(1).max(1000), newPassword: z.string().min(1).max(1000) }).strict();
/** Change the e-mail address while signed in: confirmed with the password. */
export const changeEmailSchema = z.object({ email: accountEmail, password: z.string().min(1).max(1000) }).strict();
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type ChangeEmailInput = z.infer<typeof changeEmailSchema>;

/** ACC-2 and ACC-3: the one-time token from the e-mail (base64url, 43 characters). */
const oneTimeToken = z.string().trim().regex(/^[A-Za-z0-9_-]{32,128}$/, 'not a valid link');
export const verifyEmailSchema = z.object({ token: oneTimeToken }).strict();
export const forgotPasswordSchema = z.object({ email: accountEmail }).strict();
export const resetPasswordSchema = z.object({ token: oneTimeToken, password: z.string().min(1).max(1000) }).strict();
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type DeleteAccountInput = z.infer<typeof deleteAccountSchema>;
export type ProfileInput = z.infer<typeof profileSchema>;
export type MatchFilterInput = z.infer<typeof matchFilterSchema>;
export type AgentRunInput = z.infer<typeof agentRunSchema>;
export type EmployerJobInput = z.infer<typeof employerJobSchema>;
export type PassportInput = z.infer<typeof passportSchema>;
export type CreateApplicationInput = z.infer<typeof createApplicationSchema>;
export type ConfirmApplicationInput = z.infer<typeof confirmApplicationSchema>;
export type StatementInput = z.infer<typeof statementSchema>;
export type InterviewFeedbackInput = z.infer<typeof interviewFeedbackSchema>;

// ----- applying on the person's behalf (P3) -------------------------------------------

const httpUrl = z.string().trim().url().max(2000).refine((v) => /^https?:\/\//i.test(v), 'must be an http(s) URL');
const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/, 'must be a SHA-256 hex digest');

/**
 * A host that must never be a target address: loopback, cloud-metadata/link-local (169.254/16),
 * and the private IPv4/IPv6 ranges. A legitimate employer application page is never one of these.
 * Blocking them here keeps an attacker from storing an internal address as an application URL, so
 * the invariant holds even if something ever fetches these URLs server-side (defence in depth).
 */
export function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h === '::1' || h === '::' || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe80:/.test(h) || h.startsWith('::ffff:')) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a === 0 || a === 127 || a === 10) return true;
    if (a === 169 && b === 254) return true; // link-local incl. cloud metadata 169.254.169.254
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
  }
  return false;
}

/** An https:// URL that does not point at a private or internal address. */
const publicHttpsUrl = z
  .string()
  .trim()
  .url()
  .max(2000)
  .refine((u) => u.startsWith('https://'), 'an https:// address')
  .refine((u) => {
    try {
      return !isPrivateHost(new URL(u).hostname);
    } catch {
      return false;
    }
  }, 'must not point to a private or internal address');

/** APP-7: what proves an application was sent. The site's own confirmation text is required. */
export const receiptSchema = z
  .object({
    pageUrl: httpUrl,
    confirmationText: z.string().trim().min(3).max(2000),
    documentsSha256: z.record(z.string().max(40), sha256Hex).refine((r) => Object.keys(r).length <= 10, 'at most 10 documents').default({}),
  })
  .strict();

/** "I have submitted it": the person records the confirmation page they saw. */
export const outcomeSchema = z.object({ outcome: z.enum(['interview', 'rejected', 'no-reply']) }).strict();

export const submittedSchema = z.object({ pageUrl: httpUrl, confirmationText: z.string().trim().min(3).max(2000) }).strict();

export const authorisationSchema = z
  .object({ enabled: z.boolean(), scopeVersion: z.string().trim().max(60).optional() })
  .strict();

export const pauseSchema = z.object({ paused: z.boolean() }).strict();

/** A person asks to add credit. The payment gateway is a seam (Stripe / BitriPay / KODA): not wired yet. */
export const topUpSchema = z
  .object({ amountMinor: z.number().int().positive().max(100_000_000), provider: z.enum(['stripe', 'bitripay', 'koda']).optional() })
  .strict();
export type TopUpInput = z.infer<typeof topUpSchema>;

/** Operator-only: add (or, with a negative amount, correct) a person's credit balance. Not personal data. */
export const operatorCreditSchema = z
  .object({
    userId: text(200),
    amountMinor: z.number().int().gte(-100_000_000).lte(100_000_000).refine((n) => n !== 0, 'amountMinor must not be zero'),
    currency: z.string().trim().regex(/^[A-Za-z]{3}$/, 'currency must be a 3-letter ISO code').optional(),
    reference: z.string().trim().max(200).optional(),
  })
  .strict();
export type OperatorCreditInput = z.infer<typeof operatorCreditSchema>;

// ----- admin accounts (a separate realm; these carry no user data) -----
/** Step 1 of admin sign-in: email + password. */
export const adminLoginSchema = z.object({ email: accountEmail, password: z.string().min(1).max(1000) }).strict();
export type AdminLoginInput = z.infer<typeof adminLoginSchema>;

/** A 6-digit TOTP code (spaces are tolerated and stripped before checking). */
const totpCode = z.string().trim().regex(/^\d[\d\s]{4,14}$/, 'enter the 6-digit code from your authenticator app');
/** The intermediate sign-in tokens are HS256 JWTs: three dot-separated base64url segments. */
const challengeToken = z.string().regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/, 'not a valid sign-in token');

/** Step 2a: exchange the MFA challenge for a full admin token. */
export const adminMfaSchema = z.object({ challengeToken, code: totpCode }).strict();
export type AdminMfaInput = z.infer<typeof adminMfaSchema>;

/** Step 2b (first sign-in): confirm MFA enrolment with a code. */
export const adminEnrollSchema = z.object({ enrollToken: challengeToken, code: totpCode }).strict();
export type AdminEnrollInput = z.infer<typeof adminEnrollSchema>;

/** What the extension reports after working on one queued application. */
export const queueResultSchema = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('submitted'), receipt: receiptSchema }).strict(),
  z.object({ outcome: z.literal('held'), reasons: z.array(z.string().trim().min(1).max(300)).min(1).max(30) }).strict(),
  z.object({ outcome: z.literal('uncertain'), pageUrl: httpUrl.optional() }).strict(),
]);

const shortAnswer = z.string().trim().min(1).max(500);
export const screeningSchema = z
  .object({
    noticePeriod: shortAnswer.optional(),
    salaryExpectation: shortAnswer.optional(),
    dayRate: shortAnswer.optional(),
    yearsExperience: shortAnswer.optional(),
    relocation: z.boolean().optional(),
    travel: z.boolean().optional(),
    drivingLicence: z.boolean().optional(),
    // OD-6 (owner decision, 8 October 2026): declarations the person answers once.
    declarations: z
      .object({
        everConvicted: z.boolean().optional(),
        conflictOfInterest: z.boolean().optional(),
        certifyAndConsent: z.boolean().optional(),
        equalityPreferNotToSay: z.boolean().optional(),
      })
      .strict()
      .optional(),
    custom: z.record(z.string().trim().min(1).max(300), z.string().trim().min(1).max(2000)).refine((r) => Object.keys(r).length <= 200, 'at most 200 answers').default({}),
  })
  .strict();

export const questionAnswerSchema = z.object({ question: z.string().trim().min(1).max(300), answer: z.string().trim().min(1).max(2000) }).strict();

export const applicationSystemSchema = z
  .object({
    enabled: z.boolean(),
    termsCheckedAt: z.string().datetime().optional(),
    supervisedSubmissionAt: z.string().datetime().optional(),
    note: z.string().trim().max(500).optional(),
    // The employer's own domains running this system, e.g. "jobs.example.org".
    extraHosts: z
      .array(z.string().trim().toLowerCase().regex(/^(?=.{3,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/, 'a host name such as jobs.example.org'))
      .max(100)
      .optional(),
  })
  .strict();

export type ReceiptInput = z.infer<typeof receiptSchema>;
export type SubmittedInput = z.infer<typeof submittedSchema>;
export type OutcomeInput = z.infer<typeof outcomeSchema>;
export type AuthorisationInput = z.infer<typeof authorisationSchema>;
export type PauseInput = z.infer<typeof pauseSchema>;
export type QueueResultInput = z.infer<typeof queueResultSchema>;
export type ScreeningInput = z.infer<typeof screeningSchema>;
export type QuestionAnswerInput = z.infer<typeof questionAnswerSchema>;
export type ApplicationSystemInput = z.infer<typeof applicationSystemSchema>;

/** The employer's own application page for a job found on a job board (https only). */
export const applyUrlSchema = z.object({ url: publicHttpsUrl }).strict();
export type ApplyUrlInput = z.infer<typeof applyUrlSchema>;
/** A job the person found themselves: its application page and the advert as they copied it. */
export const fromLinkSchema = z
  .object({
    url: publicHttpsUrl,
    title: z.string().trim().min(2).max(200),
    employer: z.string().trim().min(2).max(200),
    location: z.string().trim().max(200).optional(),
    description: z.string().trim().min(50, 'paste the advert text (at least a few sentences)').max(30000),
  })
  .strict();
export type FromLinkInput = z.infer<typeof fromLinkSchema>;
