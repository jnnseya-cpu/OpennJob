import { z } from 'zod';
import { employerJobSchema } from './schemas';
import { PAID_EMPLOYER_PACKAGES } from '@opennjob/core';

/**
 * Request schemas for the employer-accounts realm (employers register, buy job-posting packages and
 * post jobs). All `.strict()`: an unknown key is a 400. A separate realm from candidate accounts.
 */

const employerEmail = z.string().trim().toLowerCase().email().max(254);
const version = z.string().trim().min(1).max(40);

export const employerRegisterSchema = z
  .object({
    email: employerEmail,
    password: z.string().min(1).max(1000),
    companyName: z.string().trim().min(2, 'company name is too short').max(200),
    acceptedTermsVersion: version,
    acceptedPrivacyVersion: version,
  })
  .strict();

export const employerLoginSchema = z.object({ email: employerEmail, password: z.string().min(1).max(1000) }).strict();

/** The verify-email link carries a signed JWT (three base64url segments), not a stored one-time code. */
const signedToken = z.string().trim().regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/, 'not a valid link').max(4000);
export const employerVerifyEmailSchema = z.object({ token: signedToken }).strict();

const PAID_IDS = PAID_EMPLOYER_PACKAGES.map((p) => p.id) as [string, ...string[]];
export const employerBuyPackageSchema = z.object({ packageId: z.enum(PAID_IDS) }).strict();

/** Posting a job as an employer: the company name comes from the signed-in account, not the body. */
export const employerPostJobSchema = employerJobSchema.omit({ employer: true }).strict();

export type EmployerRegisterInput = z.infer<typeof employerRegisterSchema>;
export type EmployerLoginInput = z.infer<typeof employerLoginSchema>;
export type EmployerVerifyEmailInput = z.infer<typeof employerVerifyEmailSchema>;
export type EmployerBuyPackageInput = z.infer<typeof employerBuyPackageSchema>;
export type EmployerPostJobInput = z.infer<typeof employerPostJobSchema>;
