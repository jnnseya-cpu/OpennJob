import { z } from 'zod';
import { CAMPAIGN_GOALS, CAMPAIGN_STATUSES, EVIDENCE_CLAIM_KINDS, MILESTONE_TYPES, OPPORTUNITY_SOURCE_TYPES } from '@opennjob/core';

/**
 * Strict request schemas for the OpennJob campaign career routes. `.strict()` everywhere: an unknown
 * key is a 400. Candidates may never set `independently_verified` on a claim (that is not
 * candidate self-confirmation — spec JH-02/JH-T11); the service also enforces it.
 */

const text = (max: number) => z.string().trim().min(1).max(max);
const optText = (max: number) => z.string().trim().max(max).optional().transform((v) => (v ? v : undefined));
const isoTimestamp = z.string().datetime({ offset: true });
const workingDay = z.number().int().min(1).max(7);
// Verification states a candidate may set themselves. independently_verified is excluded.
const candidateVerificationState = z.enum(['extracted_unreviewed', 'self_confirmed', 'document_supported', 'disputed', 'retired']);

export const createCampaignSchema = z
  .object({
    goal: z.enum(CAMPAIGN_GOALS as unknown as [string, ...string[]]),
    timezone: optText(64),
    workingDays: z.array(workingDay).min(1).max(7).optional(),
    dailyApplicationTarget: z.number().int().min(0).max(100).optional(),
    dailyContactTarget: z.number().int().min(0).max(100).optional(),
    enabledTasks: z.object({ reminders: z.boolean(), weeklyReview: z.boolean(), planning: z.boolean() }).strict().optional(),
    hardConstraints: z.array(text(200)).max(50).optional(),
  })
  .strict();
export type CreateCampaignInput = z.infer<typeof createCampaignSchema>;

export const updateCampaignSchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    status: z.enum(CAMPAIGN_STATUSES as unknown as [string, ...string[]]).optional(),
    goal: z.enum(CAMPAIGN_GOALS as unknown as [string, ...string[]]).optional(),
    timezone: optText(64),
    workingDays: z.array(workingDay).min(1).max(7).optional(),
    dailyApplicationTarget: z.number().int().min(0).max(100).optional(),
    dailyContactTarget: z.number().int().min(0).max(100).optional(),
    enabledTasks: z.object({ reminders: z.boolean(), weeklyReview: z.boolean(), planning: z.boolean() }).strict().optional(),
    hardConstraints: z.array(text(200)).max(50).optional(),
  })
  .strict();
export type UpdateCampaignInput = z.infer<typeof updateCampaignSchema>;

export const saveRevisionSchema = z
  .object({
    cvText: text(100_000),
    origin: z.enum(['profile', 'paste', 'upload']).optional(),
    sourceLocator: optText(200),
    confirm: z.boolean().optional(),
  })
  .strict();
export type SaveRevisionInput = z.infer<typeof saveRevisionSchema>;

export const createClaimSchema = z
  .object({
    revisionId: text(64),
    kind: z.enum(EVIDENCE_CLAIM_KINDS as unknown as [string, ...string[]]),
    value: z.record(z.string(), z.unknown()),
    evidenceSnippet: optText(5_000),
    sourceLocator: optText(200),
    verificationState: candidateVerificationState.optional(),
    confidence: z.enum(['low', 'medium', 'high']).optional(),
    sensitive: z.boolean().optional(),
  })
  .strict();
export type CreateClaimInput = z.infer<typeof createClaimSchema>;

export const updateClaimSchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    value: z.record(z.string(), z.unknown()).optional(),
    evidenceSnippet: optText(5_000),
    sourceLocator: optText(200),
    verificationState: candidateVerificationState.optional(),
    confidence: z.enum(['low', 'medium', 'high']).optional(),
    sensitive: z.boolean().optional(),
  })
  .strict();
export type UpdateClaimInput = z.infer<typeof updateClaimSchema>;

export const captureOpportunitySchema = z
  .object({
    title: text(300),
    employer: text(300),
    location: optText(200),
    agency: optText(200),
    sourceType: z.enum(OPPORTUNITY_SOURCE_TYPES as unknown as [string, ...string[]]).optional(),
    sourceRef: optText(2_000),
    jobId: optText(64),
    requisitionId: optText(120),
    description: optText(50_000),
    salaryText: optText(500),
    notes: optText(5_000),
    postedAt: isoTimestamp.optional(),
    closingAt: isoTimestamp.optional(),
  })
  .strict();
export type CaptureOpportunityInput = z.infer<typeof captureOpportunitySchema>;

export const pursueSchema = z
  .object({
    route: z.enum(['platform', 'manual']),
    applicationId: optText(64),
    externalRef: optText(300),
    openingReason: optText(500),
  })
  .strict();
export type PursueInput = z.infer<typeof pursueSchema>;

export const milestoneSchema = z
  .object({
    eventType: z.enum(MILESTONE_TYPES as unknown as [string, ...string[]]),
    occurredAt: isoTimestamp.optional(),
    note: optText(2_000),
    sourceEventId: optText(120),
  })
  .strict();
export type MilestoneInput = z.infer<typeof milestoneSchema>;
