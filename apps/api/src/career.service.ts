import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  MAX_FOLLOWUPS,
  FOLLOWUP_SEQUENCE,
  addWorkingDays,
  buildApplicationPack,
  buildPositioning,
  canonicalOpportunityKey,
  compareOffers,
  coverLetterFileName,
  coverLetterPdf,
  coverLetterText,
  cvPdf,
  deriveFreshness,
  diagnoseCampaign,
  documentAlignment,
  duplicateRelation,
  interviewPrep,
  matchJob,
  planDay,
  preferencesOf,
  qualifyOpportunity,
  summariseOutcomeFeedback,
  vacancyIntelligence,
} from '@opennjob/core';
import type {
  AlignmentReport,
  VacancyIntelligence,
  ApplicationLink,
  Campaign,
  CampaignMilestone,
  CampaignTask,
  CareerContact,
  CareerOffer,
  EmployerSignal,
  EmployerWatch,
  ComponentAssessment,
  CvRevision,
  EvidenceClaim,
  InterviewPrepPack,
  Job,
  MilestoneType,
  OpportunityQualification,
  OpportunityRecord,
  OutcomeFeedbackRecord,
  Passport,
  PlanSignal,
  PlannedAction,
  PositioningClaimInput,
  PositioningMap,
  PriorityComponentKey,
  TrackKind,
} from '@opennjob/core';
import { DEPS } from './deps';
import type { OpennJobDeps } from './deps';
import type {
  CaptureOpportunityInput,
  CreateCampaignInput,
  CreateClaimInput,
  CreateContactInput,
  CreateOfferInput,
  CreateSignalInput,
  CreateWatchInput,
  MilestoneInput,
  PursueInput,
  RecordOutcomeFeedbackInput,
  SaveRevisionInput,
  UpdateCampaignInput,
  UpdateClaimInput,
  UpdateContactInput,
  UpdateOfferInput,
} from './career.schemas';

/** Milestone types a candidate may self-report. A canonical receipt is recorded by the platform, not here. */
const CANDIDATE_MILESTONES = new Set<MilestoneType>([
  'opportunity_saved',
  'submission_reported',
  'recruiter_screen',
  'interview_scheduled',
  'interview_completed',
  'final_stage',
  'offer_received',
  'offer_declined',
  'offer_accepted',
  'start_confirmed',
  'rejected',
  'withdrawn',
  'on_hold',
]);

/**
 * OpennJob campaign — candidate-side career campaign service (Phase 1). Every method is scoped by the
 * authenticated userId (never from a body/query/path). The whole service is gated by the
 * `careerCampaignEnabled` feature flag: when off, every route behaves as not found, so the feature
 * is invisible and inert in production until the owner enables it. It reuses the existing
 * repository, clock, id generator and event bus; it never forks the application engine or the
 * safety policy, and it stores no declarations.
 */
@Injectable()
export class CareerService {
  constructor(@Inject(DEPS) private readonly deps: OpennJobDeps) {}

  /** True when the feature flag is on. */
  get enabled(): boolean {
    return this.deps.config.careerCampaignEnabled === true;
  }

  private ensureEnabled(): void {
    if (!this.enabled) throw new NotFoundException('Not found');
  }

  private now(): string {
    return this.deps.clock().toISOString();
  }

  private async emit(userId: string, type: string, payload: Record<string, string | number | boolean>): Promise<void> {
    await this.deps.eventBus.publish({ id: this.deps.newId(), type, userId, occurredAt: this.now(), payload });
  }

  // ----- JH-01 campaign --------------------------------------------------------------

  /** Read-only campaign state for the command centre. Reports the existing min-score separately. */
  async getState(userId: string) {
    this.ensureEnabled();
    const campaign = (await this.deps.repository.getActiveCampaign(userId)) ?? null;
    const profile = await this.deps.repository.getProfile(userId);
    return {
      enabled: true as const,
      campaign,
      // The existing auto-apply threshold lives on the profile and is NOT changed by the campaign.
      existingMinScore: profile?.preferences?.minScore ?? null,
    };
  }

  async createCampaign(userId: string, input: CreateCampaignInput): Promise<Campaign> {
    this.ensureEnabled();
    const existing = await this.deps.repository.getActiveCampaign(userId);
    if (existing) throw new ConflictException('An active campaign already exists');
    const now = this.now();
    const campaign: Campaign = {
      id: this.deps.newId(),
      userId,
      status: 'active',
      goal: input.goal as Campaign['goal'],
      timezone: input.timezone ?? 'Europe/London',
      workingDays: input.workingDays ?? [1, 2, 3, 4, 5],
      dailyApplicationTarget: input.dailyApplicationTarget ?? 4,
      dailyContactTarget: input.dailyContactTarget ?? 2,
      enabledTasks: input.enabledTasks ?? { reminders: true, weeklyReview: true, planning: true },
      hardConstraints: input.hardConstraints ?? [],
      configVersion: 1,
      createdAt: now,
      updatedAt: now,
    };
    await this.deps.repository.saveCampaign(campaign);
    await this.emit(userId, 'career.campaign_started', { goal: campaign.goal });
    return campaign;
  }

  async updateCampaign(userId: string, id: string, input: UpdateCampaignInput): Promise<Campaign> {
    this.ensureEnabled();
    const campaign = await this.deps.repository.getCampaign(userId, id);
    if (!campaign) throw new NotFoundException('Not found');
    if (campaign.configVersion !== input.expectedVersion) throw new ConflictException('Campaign was changed elsewhere; reload and retry');
    const updated: Campaign = {
      ...campaign,
      status: (input.status as Campaign['status']) ?? campaign.status,
      goal: (input.goal as Campaign['goal']) ?? campaign.goal,
      timezone: input.timezone ?? campaign.timezone,
      workingDays: input.workingDays ?? campaign.workingDays,
      dailyApplicationTarget: input.dailyApplicationTarget ?? campaign.dailyApplicationTarget,
      dailyContactTarget: input.dailyContactTarget ?? campaign.dailyContactTarget,
      enabledTasks: input.enabledTasks ?? campaign.enabledTasks,
      hardConstraints: input.hardConstraints ?? campaign.hardConstraints,
      configVersion: campaign.configVersion + 1,
      updatedAt: this.now(),
    };
    await this.deps.repository.saveCampaign(updated);
    return updated;
  }

  async pauseCampaign(userId: string, id: string): Promise<Campaign> {
    this.ensureEnabled();
    const campaign = await this.deps.repository.getCampaign(userId, id);
    if (!campaign) throw new NotFoundException('Not found');
    // Pausing add-on campaign tasks is separate from the existing standing authorisation / pause.
    const updated: Campaign = { ...campaign, status: 'paused', configVersion: campaign.configVersion + 1, updatedAt: this.now() };
    await this.deps.repository.saveCampaign(updated);
    return updated;
  }

  // ----- JH-02 evidence vault --------------------------------------------------------

  private hash(text: string): string {
    return createHash('sha256').update(text.trim().replace(/\s+/g, ' '), 'utf8').digest('hex');
  }

  async listEvidence(userId: string) {
    this.ensureEnabled();
    const [revisions, claims] = await Promise.all([
      this.deps.repository.listCvRevisions(userId),
      this.deps.repository.listEvidenceClaims(userId),
    ]);
    return { revisions, claims, activeRevision: revisions[0] ?? null };
  }

  /** Snapshot the candidate's CV text as an immutable revision. A no-op (same hash) returns the existing one. */
  async saveRevision(userId: string, input: SaveRevisionInput): Promise<CvRevision> {
    this.ensureEnabled();
    const contentHash = this.hash(input.cvText);
    const existing = await this.deps.repository.findCvRevisionByHash(userId, contentHash);
    if (existing) return existing;
    const all = await this.deps.repository.listCvRevisions(userId);
    const revisionNo = (all[0]?.revisionNo ?? 0) + 1;
    const revision: CvRevision = {
      id: this.deps.newId(),
      userId,
      revisionNo,
      cvText: input.cvText,
      contentHash,
      origin: input.origin ?? 'paste',
      sourceLocator: input.sourceLocator,
      supersedesId: all[0]?.id,
      confirmationState: input.confirm ? 'confirmed' : 'draft',
      createdAt: this.now(),
    };
    await this.deps.repository.saveCvRevision(revision);
    await this.emit(userId, 'career.evidence_revision_confirmed', { revisionNo, confirmed: revision.confirmationState === 'confirmed' });
    return revision;
  }

  async createClaim(userId: string, input: CreateClaimInput): Promise<EvidenceClaim> {
    this.ensureEnabled();
    const revision = await this.deps.repository.getCvRevision(userId, input.revisionId);
    if (!revision) throw new BadRequestException('Unknown CV revision');
    const now = this.now();
    const claim: EvidenceClaim = {
      claimId: this.deps.newId(),
      userId,
      revisionId: input.revisionId,
      kind: input.kind as EvidenceClaim['kind'],
      value: input.value,
      evidenceSnippet: input.evidenceSnippet,
      sourceLocator: input.sourceLocator,
      // A candidate can never set independently_verified; the schema already excludes it.
      verificationState: (input.verificationState as EvidenceClaim['verificationState']) ?? 'extracted_unreviewed',
      confidence: input.confidence,
      confirmedAt: input.verificationState === 'self_confirmed' ? now : undefined,
      sensitive: input.sensitive ?? false,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    await this.deps.repository.saveEvidenceClaim(claim);
    return claim;
  }

  /** A correction writes a new immutable superseding revision of the claim (version bump). */
  async updateClaim(userId: string, claimId: string, input: UpdateClaimInput): Promise<EvidenceClaim> {
    this.ensureEnabled();
    const claim = await this.deps.repository.getEvidenceClaim(userId, claimId);
    if (!claim) throw new NotFoundException('Not found');
    if (claim.version !== input.expectedVersion) throw new ConflictException('Claim was changed elsewhere; reload and retry');
    const now = this.now();
    const updated: EvidenceClaim = {
      ...claim,
      value: input.value ?? claim.value,
      evidenceSnippet: input.evidenceSnippet ?? claim.evidenceSnippet,
      sourceLocator: input.sourceLocator ?? claim.sourceLocator,
      verificationState: (input.verificationState as EvidenceClaim['verificationState']) ?? claim.verificationState,
      confidence: input.confidence ?? claim.confidence,
      confirmedAt: input.verificationState === 'self_confirmed' ? now : claim.confirmedAt,
      sensitive: input.sensitive ?? claim.sensitive,
      version: claim.version + 1,
      updatedAt: now,
    };
    await this.deps.repository.saveEvidenceClaim(updated);
    return updated;
  }

  // ----- JH-04 / JH-05 opportunity capture, dedupe, freshness ------------------------

  private async requireActiveCampaign(userId: string): Promise<Campaign> {
    const campaign = await this.deps.repository.getActiveCampaign(userId);
    if (!campaign) throw new BadRequestException('Start a campaign first');
    return campaign;
  }

  async listOpportunities(userId: string): Promise<OpportunityRecord[]> {
    this.ensureEnabled();
    return this.deps.repository.listOpportunities(userId);
  }

  async getOpportunity(userId: string, id: string): Promise<OpportunityRecord> {
    this.ensureEnabled();
    const opp = await this.deps.repository.getOpportunity(userId, id);
    if (!opp) throw new NotFoundException('Not found');
    return opp;
  }

  async captureOpportunity(userId: string, input: CaptureOpportunityInput): Promise<{ opportunity: OpportunityRecord; duplicate: boolean }> {
    this.ensureEnabled();
    const campaign = await this.requireActiveCampaign(userId);
    const sourceType = (input.sourceType as OpportunityRecord['sourceType']) ?? (input.sourceRef ? 'link' : input.description ? 'paste' : 'manual_lead');
    const canonicalKey = canonicalOpportunityKey({
      jobId: input.jobId,
      sourceRef: input.sourceRef,
      employer: input.employer,
      title: input.title,
      location: input.location,
      requisitionId: input.requisitionId,
      description: input.description,
    });
    const existing = await this.deps.repository.findOpportunityByCanonicalKey(userId, campaign.id, canonicalKey);
    if (existing) return { opportunity: existing, duplicate: true };
    const now = this.now();
    const freshness = deriveFreshness({ sourceType, postedAt: input.postedAt, closingAt: input.closingAt, now: this.deps.clock() });
    const opportunity: OpportunityRecord = {
      id: this.deps.newId(),
      userId,
      campaignId: campaign.id,
      jobId: input.jobId ?? null,
      sourceType,
      sourceRef: input.sourceRef,
      canonicalKey,
      title: input.title,
      employer: input.employer,
      location: input.location,
      agency: input.agency,
      snapshot: { description: input.description, salaryText: input.salaryText, notes: input.notes, captureProvenance: `captured by candidate (${sourceType})` },
      postedAt: input.postedAt,
      closingAt: input.closingAt,
      firstSeenAt: now,
      freshness,
      status: sourceType === 'manual_lead' ? 'signal_only' : 'captured',
      createdAt: now,
      updatedAt: now,
    };
    await this.deps.repository.saveOpportunity(opportunity);
    await this.emit(userId, 'career.opportunity_saved', { sourceType, freshness });
    return { opportunity, duplicate: false };
  }

  /** Whether another captured opportunity is the same or a possible duplicate (candidate decides). */
  async duplicatesOf(userId: string, opportunityId: string): Promise<{ same: string[]; possible: string[] }> {
    this.ensureEnabled();
    const target = await this.getOpportunity(userId, opportunityId);
    const all = await this.deps.repository.listOpportunities(userId);
    const same: string[] = [];
    const possible: string[] = [];
    for (const o of all) {
      if (o.id === target.id) continue;
      const rel = duplicateRelation(
        { canonicalKey: target.canonicalKey, employer: target.employer, title: target.title, location: target.location, agency: target.agency },
        { canonicalKey: o.canonicalKey, employer: o.employer, title: o.title, location: o.location, agency: o.agency },
      );
      if (rel === 'same') same.push(o.id);
      else if (rel === 'possible') possible.push(o.id);
    }
    return { same, possible };
  }

  // ----- JH-10 pursue + application link + milestones ---------------------------------

  /**
   * Link an opportunity to the candidate's workflow. Platform route binds an existing canonical
   * application the candidate already owns (never forks submission); manual route records an
   * external application the candidate reports. A signal-only lead can never be pursued.
   */
  async pursue(userId: string, opportunityId: string, input: PursueInput): Promise<ApplicationLink> {
    this.ensureEnabled();
    const opp = await this.getOpportunity(userId, opportunityId);
    if (opp.status === 'signal_only' || opp.freshness === 'signal_only') throw new BadRequestException('A signal-only lead has no vacancy to apply to');
    if (opp.freshness === 'expired' || opp.freshness === 'closed') throw new BadRequestException('This opportunity is expired or closed');
    const existingLink = await this.deps.repository.findApplicationLinkByOpportunity(userId, opportunityId);
    if (existingLink) return existingLink;

    let applicationId: string | null = null;
    let externalRef: string | null = null;
    if (input.route === 'platform') {
      if (!input.applicationId) throw new BadRequestException('Platform route needs an existing application id');
      const application = await this.deps.repository.getApplication(userId, input.applicationId);
      if (!application) throw new BadRequestException('Unknown application');
      // An in-flight/uncertain existing submission blocks a duplicate link to it (spec JH-05/JH-10).
      const already = await this.deps.repository.findApplicationLinkByApplication(userId, input.applicationId);
      if (already) throw new ConflictException('That application is already linked to a campaign opportunity');
      applicationId = input.applicationId;
    } else {
      externalRef = input.externalRef ?? null;
    }
    const now = this.now();
    const link: ApplicationLink = {
      id: this.deps.newId(),
      userId,
      opportunityId,
      applicationId,
      externalRef,
      openingReason: input.openingReason ?? '',
      routeType: input.route,
      createdAt: now,
      updatedAt: now,
    };
    await this.deps.repository.saveApplicationLink(link);
    await this.deps.repository.saveOpportunity({ ...opp, status: 'pursued', updatedAt: now });
    await this.emit(userId, 'career.application_linked', { route: input.route });
    return link;
  }

  /** A candidate-reported milestone. Idempotent on sourceEventId; corrections append, never rewrite. */
  async recordMilestone(userId: string, linkId: string, input: MilestoneInput): Promise<CampaignMilestone> {
    this.ensureEnabled();
    const link = await this.deps.repository.getApplicationLink(userId, linkId);
    if (!link) throw new NotFoundException('Not found');
    const eventType = input.eventType as MilestoneType;
    if (!CANDIDATE_MILESTONES.has(eventType)) throw new BadRequestException('That milestone is recorded by the platform, not self-reported');
    if (input.sourceEventId) {
      const dup = await this.deps.repository.findMilestoneBySourceEvent(userId, input.sourceEventId);
      if (dup) return dup;
    }
    const milestone: CampaignMilestone = {
      id: this.deps.newId(),
      userId,
      applicationLinkId: linkId,
      eventType,
      occurredAt: input.occurredAt ?? this.now(),
      sourceType: 'candidate_reported',
      sourceEventId: input.sourceEventId,
      note: input.note,
      createdAt: this.now(),
    };
    await this.deps.repository.saveMilestone(milestone);
    await this.emit(userId, 'career.milestone_recorded', { eventType });
    // JH-12: a reported submission seeds the default +3/+7/+12 working-day candidate-review follow-ups.
    if (eventType === 'submission_reported') await this.generateFollowups(userId, link.id, milestone.occurredAt);
    return milestone;
  }

  /** Idempotently create the default follow-up review tasks for one application link. */
  private async generateFollowups(userId: string, linkId: string, fromISO: string): Promise<void> {
    const campaign = await this.deps.repository.getActiveCampaign(userId);
    const timezone = campaign?.timezone ?? 'Europe/London';
    const workingDays = campaign?.workingDays ?? [1, 2, 3, 4, 5];
    for (let i = 0; i < FOLLOWUP_SEQUENCE.length; i += 1) {
      const offset = FOLLOWUP_SEQUENCE[i];
      if (offset === undefined) continue;
      const dedupeKey = `${userId}:${linkId}:${i}:1`;
      const existing = await this.deps.repository.findTaskByDedupeKey(userId, dedupeKey);
      if (existing) continue;
      const now = this.now();
      const task: CampaignTask = {
        id: this.deps.newId(),
        userId,
        applicationLinkId: linkId,
        type: 'followup_review',
        dueAt: addWorkingDays(fromISO, offset, workingDays),
        timezone,
        sequenceIndex: i,
        status: 'pending',
        reason: `Review whether to follow up (working day ${offset} after your reported submission).`,
        dedupeKey,
        createdAt: now,
        updatedAt: now,
      };
      await this.deps.repository.saveTask(task);
    }
    await this.emit(userId, 'career.followups_generated', { count: FOLLOWUP_SEQUENCE.length });
  }

  // ----- JH-11 relationship CRM (candidate-owned; drafts only, never auto-sends) --------

  async listContacts(userId: string): Promise<CareerContact[]> {
    this.ensureEnabled();
    return this.deps.repository.listContacts(userId);
  }

  async createContact(userId: string, input: CreateContactInput): Promise<CareerContact> {
    this.ensureEnabled();
    const now = this.now();
    const contact: CareerContact = {
      id: this.deps.newId(),
      userId,
      name: input.name,
      role: input.role,
      organisation: input.organisation,
      email: input.email,
      link: input.link,
      source: input.source,
      relationshipType: input.relationshipType as CareerContact['relationshipType'],
      confidence: (input.confidence ?? 'unknown') as CareerContact['confidence'],
      preferredChannel: input.preferredChannel,
      replyState: 'none',
      opportunityIds: input.opportunityIds ?? [],
      notes: input.notes,
      followUpCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    await this.deps.repository.saveContact(contact);
    await this.emit(userId, 'career.contact_created', { relationshipType: contact.relationshipType });
    return contact;
  }

  async updateContact(userId: string, id: string, input: UpdateContactInput): Promise<CareerContact> {
    this.ensureEnabled();
    const existing = await this.deps.repository.getContact(userId, id);
    if (!existing) throw new NotFoundException('Not found');
    const next: CareerContact = {
      ...existing,
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.role !== undefined ? { role: input.role } : {}),
      ...(input.organisation !== undefined ? { organisation: input.organisation } : {}),
      ...(input.email !== undefined ? { email: input.email } : {}),
      ...(input.link !== undefined ? { link: input.link } : {}),
      ...(input.relationshipType !== undefined ? { relationshipType: input.relationshipType as CareerContact['relationshipType'] } : {}),
      ...(input.confidence !== undefined ? { confidence: input.confidence as CareerContact['confidence'] } : {}),
      ...(input.preferredChannel !== undefined ? { preferredChannel: input.preferredChannel } : {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
      ...(input.opportunityIds !== undefined ? { opportunityIds: input.opportunityIds } : {}),
      // Recording a reply/opt-out/invalid/suppressed stops all future reminders (JH-11).
      ...(input.replyState !== undefined ? { replyState: input.replyState as CareerContact['replyState'] } : {}),
      ...(input.lastInteractionAt !== undefined ? { lastInteractionAt: input.lastInteractionAt } : {}),
      ...(input.nextActionAt !== undefined ? { nextActionAt: input.nextActionAt } : {}),
      updatedAt: this.now(),
    };
    await this.deps.repository.saveContact(next);
    return next;
  }

  async deleteContact(userId: string, id: string): Promise<void> {
    this.ensureEnabled();
    const existing = await this.deps.repository.getContact(userId, id);
    if (!existing) throw new NotFoundException('Not found');
    await this.deps.repository.deleteContact(userId, id);
    await this.emit(userId, 'career.contact_deleted', {});
  }

  /**
   * A targeted DRAFT message for one contact and one opportunity. It is never sent here: the
   * candidate edits, copies or sends it. Honours the frequency cap (max 3 follow-ups) and suppression
   * (a recorded reply/opt-out/invalid/suppressed stops drafting). No claim of a prior connection is
   * made when the relationship confidence is unknown.
   */
  async draftContactMessage(userId: string, contactId: string, opportunityId: string): Promise<{ draft: string; followUpCount: number }> {
    this.ensureEnabled();
    const contact = await this.deps.repository.getContact(userId, contactId);
    if (!contact) throw new NotFoundException('Not found');
    if (contact.replyState !== 'none') throw new ConflictException('This contact has replied, opted out or is suppressed — no further outreach is drafted');
    if (contact.followUpCount >= MAX_FOLLOWUPS) throw new ConflictException(`You have reached the follow-up cap (${MAX_FOLLOWUPS}) for this contact`);
    const opp = await this.getOpportunity(userId, opportunityId);
    const profile = await this.deps.repository.getProfile(userId);
    const role = opp.title || 'the role';
    const employer = opp.employer ? ` at ${opp.employer}` : '';
    const greetingName = contact.name.split(' ')[0] ?? contact.name;
    const connection = contact.confidence === 'confirmed' ? 'Thank you for your time previously. ' : '';
    const evidence = profile?.cvText ? 'My background lines up closely with what the role needs, and I can share specific examples.' : 'I can share specific examples of relevant experience.';
    const draft = [
      `Hello ${greetingName},`,
      '',
      `${connection}I am interested in ${role}${employer} and wanted to introduce myself.`,
      evidence,
      'Would you be open to a short conversation about the role and whether I might be a good fit?',
      '',
      'Thank you,',
    ].join('\n');
    return { draft, followUpCount: contact.followUpCount };
  }

  // ----- JH-12 follow-up tasks + daily action planner ----------------------------------

  async listTasks(userId: string): Promise<CampaignTask[]> {
    this.ensureEnabled();
    return this.deps.repository.listTasks(userId);
  }

  async completeTask(userId: string, id: string, status: 'done' | 'cancelled' | 'snoozed'): Promise<CampaignTask> {
    this.ensureEnabled();
    const existing = await this.deps.repository.getTask(userId, id);
    if (!existing) throw new NotFoundException('Not found');
    const next: CampaignTask = { ...existing, status, updatedAt: this.now() };
    await this.deps.repository.saveTask(next);
    return next;
  }

  /**
   * The deterministic daily plan: up to five high-value next actions plus a backlog. It assembles
   * signals from pending tasks and captured opportunities and ranks them with the pure planDay()
   * core — it never invokes AI, never sends anything, and runs only on demand.
   */
  async plan(userId: string): Promise<{ top: PlannedAction[]; backlog: PlannedAction[] }> {
    this.ensureEnabled();
    const [tasks, opportunities] = await Promise.all([
      this.deps.repository.listTasks(userId),
      this.deps.repository.listOpportunities(userId),
    ]);
    const signals: PlanSignal[] = [];
    for (const t of tasks) {
      if (t.status !== 'pending') continue;
      const kind = t.type === 'followup_review' ? 'overdue_followup'
        : t.type === 'interview' ? 'interview'
        : t.type === 'resolve_uncertain' ? 'uncertain'
        : t.type === 'network' ? 'network'
        : 'prep';
      signals.push({ kind, ref: t.id, label: t.reason, dueAt: t.dueAt });
    }
    const linkedOppIds = new Set((await this.deps.repository.listApplicationLinks(userId)).map((l) => l.opportunityId));
    for (const o of opportunities) {
      if (linkedOppIds.has(o.id)) continue; // already pursued
      if (['expired', 'closed', 'unavailable', 'source_blocked', 'signal_only'].includes(o.freshness)) continue;
      signals.push({ kind: 'qualified_opportunity', ref: o.id, label: `Consider applying: ${o.title}`, dueAt: o.closingAt });
    }
    return planDay(signals, this.now());
  }

  // ----- JH-13 interview intelligence room (preparation only; reuses evidence) ----------

  async interviewRoom(userId: string, opportunityId: string): Promise<{ opportunityId: string; jobId: string | null; prep: InterviewPrepPack }> {
    this.ensureEnabled();
    const opp = await this.getOpportunity(userId, opportunityId);
    const claims = await this.deps.repository.listEvidenceClaims(userId);
    const starClaims = claims.map((c) => ({ claimId: c.claimId, verificationState: c.verificationState, value: c.value }));
    const job = opp.jobId ? await this.deps.repository.getJob(opp.jobId) : undefined;
    const profile = await this.deps.repository.getProfile(userId);
    let unmetEssential: string[] = [];
    let criteria: { label: string; essential: boolean }[] = [];
    if (job) {
      criteria = job.criteria.map((c) => ({ label: c.label, essential: c.essential }));
      if (profile) {
        const passport = (await this.deps.repository.getPassport(userId)) ?? ({ rightToWorkConfirmed: false, training: [], referees: [] } as Passport);
        unmetEssential = matchJob(job, profile.cvText, passport, preferencesOf(profile)).unmetEssential;
      }
    }
    const prep = interviewPrep({ job: { title: opp.title, criteria }, unmetEssential, claims: starClaims });
    return { opportunityId: opp.id, jobId: opp.jobId ?? null, prep };
  }

  async timeline(userId: string, linkId: string): Promise<CampaignMilestone[]> {
    this.ensureEnabled();
    const link = await this.deps.repository.getApplicationLink(userId, linkId);
    if (!link) throw new NotFoundException('Not found');
    return this.deps.repository.listMilestones(userId, linkId);
  }

  async listApplicationLinks(userId: string): Promise<ApplicationLink[]> {
    this.ensureEnabled();
    return this.deps.repository.listApplicationLinks(userId);
  }

  // ----- JH-06 candidate opportunity qualification (advisory priority score) -----------

  /**
   * The advisory campaign priority score for one captured opportunity. It reuses the EXISTING
   * matcher for the match component (no new scoring of fit) and derives only freshness and
   * geography deterministically from confirmed data; everything else stays 'unknown' until evidence
   * mapping (later phase). It never touches eligibility, the 80% rule or any submission policy.
   */
  async qualify(userId: string, opportunityId: string): Promise<OpportunityQualification> {
    this.ensureEnabled();
    const opp = await this.getOpportunity(userId, opportunityId);
    const profile = await this.deps.repository.getProfile(userId);
    const passport = (await this.deps.repository.getPassport(userId)) ?? ({ rightToWorkConfirmed: false, training: [], referees: [] } as Passport);
    const preferences = preferencesOf(profile);
    const components: Partial<Record<PriorityComponentKey, ComponentAssessment>> = {};

    let originalMatch = { score: 0, eligible: true, unmetEssential: [] as string[] };
    const job = opp.jobId ? await this.deps.repository.getJob(opp.jobId) : undefined;
    if (job && profile) {
      const m = matchJob(job, profile.cvText, passport, preferences);
      originalMatch = { score: m.score, eligible: m.eligible, unmetEssential: m.unmetEssential };
    } else {
      // No catalogue match for a manually captured opportunity: the match component is honestly unknown.
      components.match = { state: 'unknown', reason: 'No catalogue vacancy is linked yet, so the existing match cannot be computed.' };
    }

    // Freshness and route confidence: mapped from the stored freshness (deterministic).
    const freshnessValue: Record<string, number> = {
      verified_live: 1, first_seen: 0.8, stale_unverified: 0.4, signal_only: 0.2,
      expired: 0, closed: 0, unavailable: 0, source_blocked: 0,
    };
    components.freshness = { state: 'assessed', value: freshnessValue[opp.freshness] ?? 0, reason: `Freshness: ${opp.freshness}.` };

    // Geography: only when the person has confirmed places and the advert names a location.
    if (opp.location && preferences.cities?.length) {
      const hit = preferences.cities.some((c) => opp.location!.toLowerCase().includes(c.toLowerCase()));
      components.geography = { state: 'assessed', value: hit ? 1 : 0.3, reason: hit ? 'Matches a location you confirmed.' : 'Location known but not one you confirmed.' };
    }

    const revisions = await this.deps.repository.listCvRevisions(userId);
    return qualifyOpportunity({
      opportunityId: opp.id,
      jobRevisionHash: opp.canonicalKey,
      evidenceRevisionId: revisions[0]?.id ?? 'none',
      originalMatch,
      components,
    });
  }

  // ----- JH-03 career positioning and target tracks -----------------------------------

  /** A deterministic positioning map from the candidate's confirmed titles, claims and constraints. */
  async positioning(userId: string): Promise<PositioningMap> {
    this.ensureEnabled();
    const profile = await this.deps.repository.getProfile(userId);
    const claims = await this.deps.repository.listEvidenceClaims(userId);
    const campaign = await this.deps.repository.getActiveCampaign(userId);
    const positioningClaims: PositioningClaimInput[] = claims
      .filter((c) => c.kind === 'positioning')
      .map((c) => {
        const v = c.value as { track?: string; titleFamilies?: unknown; keywordAliases?: unknown; gapQuestions?: unknown; employerCategories?: unknown };
        const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : []);
        const track = (['primary', 'adjacent', 'contract', 'stretch'] as TrackKind[]).includes(v.track as TrackKind) ? (v.track as TrackKind) : 'adjacent';
        return { claimId: c.claimId, kind: track, titleFamilies: strings(v.titleFamilies), keywordAliases: strings(v.keywordAliases), gapQuestions: strings(v.gapQuestions), employerCategories: strings(v.employerCategories) };
      })
      .filter((c) => c.titleFamilies.length > 0);
    return buildPositioning({ profile, claims: positioningClaims, exclusions: campaign?.hardConstraints ?? [] });
  }

  // ----- JH-09 Application Studio: transparent document-alignment report ---------------

  /** Reuse the EXISTING matcher to produce a transparent alignment report for a linked vacancy. */
  async studio(userId: string, opportunityId: string): Promise<{ opportunityId: string; jobId: string; applicationId: string | null; alignment: AlignmentReport; intelligence: VacancyIntelligence }> {
    this.ensureEnabled();
    const opp = await this.getOpportunity(userId, opportunityId);
    if (!opp.jobId) throw new BadRequestException('This opportunity has no linked catalogue vacancy to align against yet');
    const job = await this.deps.repository.getJob(opp.jobId);
    if (!job) throw new BadRequestException('The linked vacancy is no longer in the catalogue');
    const profile = await this.deps.repository.getProfile(userId);
    if (!profile) throw new BadRequestException('Add your CV first');
    const passport = (await this.deps.repository.getPassport(userId)) ?? ({ rightToWorkConfirmed: false, training: [], referees: [] } as Passport);
    const match = matchJob(job, profile.cvText, passport, preferencesOf(profile));
    const link = await this.deps.repository.findApplicationLinkByOpportunity(userId, opportunityId);
    const intelligence = vacancyIntelligence({
      job: { employer: job.employer, title: job.title, criteria: job.criteria },
      match,
      snapshotText: opp.snapshot.description,
    });
    return { opportunityId: opp.id, jobId: opp.jobId, applicationId: link?.applicationId ?? null, alignment: documentAlignment(match), intelligence };
  }

  /**
   * JH-09 / JH-T27 — a downloadable application pack for one opportunity. Selectable plain text plus
   * the CV and (when prepared) the cover letter as PDFs, a content hash and a path-safe file name.
   * User-scoped: getOpportunity rejects another user's id, so there is no cross-user download.
   */
  async applicationPack(userId: string, opportunityId: string) {
    this.ensureEnabled();
    const opp = await this.getOpportunity(userId, opportunityId);
    const profile = await this.deps.repository.getProfile(userId);
    if (!profile) throw new BadRequestException('Add your CV first');
    const link = await this.deps.repository.findApplicationLinkByOpportunity(userId, opportunityId);
    const application = link?.applicationId ? await this.deps.repository.getApplication(userId, link.applicationId) : undefined;
    const cvText = application?.tailoredCv || profile.cvText;
    const statement = application?.statement;

    // Align only when the opportunity is linked to a catalogue vacancy (same rule as the studio).
    let alignment: AlignmentReport | undefined;
    let job: Job | undefined;
    if (opp.jobId) {
      job = await this.deps.repository.getJob(opp.jobId);
      if (job) {
        const passport = (await this.deps.repository.getPassport(userId)) ?? ({ rightToWorkConfirmed: false, training: [], referees: [] } as Passport);
        alignment = documentAlignment(matchJob(job, profile.cvText, passport, preferencesOf(profile)));
      }
    }

    const latestRevision = (await this.deps.repository.listCvRevisions(userId))[0];
    const pack = buildApplicationPack({
      opportunityId: opp.id,
      title: opp.title,
      employer: opp.employer,
      ...(opp.location ? { location: opp.location } : {}),
      ...(opp.sourceRef ? { source: opp.sourceRef } : {}),
      cvText,
      ...(statement ? { statement } : {}),
      ...(alignment ? { alignment } : {}),
      generatedAt: this.now(),
      revision: latestRevision?.contentHash ?? 'cv-unversioned',
    });
    const contentHash = this.hash(pack.text);

    // PDF assets, base64-encoded; reuse the existing renderers. The cover letter needs a job + statement.
    const assets: { name: string; contentType: string; base64: string }[] = [
      { name: `${pack.fileName}-cv.pdf`, contentType: 'application/pdf', base64: Buffer.from(cvPdf(cvText)).toString('base64') },
    ];
    if (statement && (job || opp.jobId)) {
      const letterJob = { title: job?.title ?? opp.title, employer: job?.employer ?? opp.employer };
      assets.push({
        name: coverLetterFileName(profile),
        contentType: 'application/pdf',
        base64: Buffer.from(coverLetterPdf(coverLetterText(statement, profile, letterJob, new Date(this.now())))).toString('base64'),
      });
    }

    return { opportunityId: opp.id, applicationId: link?.applicationId ?? null, fileName: `${pack.fileName}.txt`, contentHash, revision: pack.revision, text: pack.text, assets };
  }

  // ----- JH-14 outcome intelligence (deterministic; computed from the candidate's own data) ---

  async diagnostics(userId: string) {
    this.ensureEnabled();
    const links = await this.deps.repository.listApplicationLinks(userId);
    const events = await Promise.all(links.map(async (l) => {
      const milestones = await this.deps.repository.listMilestones(userId, l.id);
      const submitted = milestones.find((m) => m.eventType === 'submission_reported');
      return {
        linkId: l.id,
        route: l.routeType,
        submittedAt: submitted?.occurredAt ?? l.createdAt,
        milestones: milestones.map((m) => ({ eventType: m.eventType, occurredAt: m.occurredAt })),
      };
    }));
    const feedback = summariseOutcomeFeedback(await this.deps.repository.listOutcomeFeedback(userId));
    return { ...diagnoseCampaign(events, this.now()), feedback };
  }

  // ----- JH-14 outcome feedback (candidate-recorded; labelled provenance; never invents a cause) --

  async recordOutcomeFeedback(userId: string, linkId: string, input: RecordOutcomeFeedbackInput): Promise<OutcomeFeedbackRecord> {
    this.ensureEnabled();
    const link = await this.deps.repository.getApplicationLink(userId, linkId);
    if (!link) throw new NotFoundException('Application not found');
    const now = this.now();
    const record: OutcomeFeedbackRecord = {
      id: this.deps.newId(),
      userId,
      linkId,
      disposition: input.disposition,
      // The candidate states the provenance; the platform never upgrades it or fabricates employer words.
      provenance: input.provenance ?? (input.feedbackText ? 'candidate_observation' : 'unknown'),
      ...(input.feedbackText ? { feedbackText: input.feedbackText } : {}),
      ...(input.stage ? { stage: input.stage } : {}),
      occurredAt: input.occurredAt ?? now,
      createdAt: now,
    };
    await this.deps.repository.saveOutcomeFeedback(record);
    await this.emit(userId, 'career.outcome_recorded', { disposition: record.disposition, provenance: record.provenance });
    return record;
  }

  async listOutcomeFeedback(userId: string) {
    this.ensureEnabled();
    return summariseOutcomeFeedback(await this.deps.repository.listOutcomeFeedback(userId));
  }

  // ----- JH-15 offers (candidate-recorded; deterministic comparison; never negotiates/commits) --

  async listOffers(userId: string): Promise<{ offers: CareerOffer[]; comparison: ReturnType<typeof compareOffers> }> {
    this.ensureEnabled();
    const offers = await this.deps.repository.listOffers(userId);
    const comparable = offers
      .filter((o) => o.amount !== undefined && o.currency && o.period)
      .map((o) => ({ offerId: o.id, employer: o.employer, amount: o.amount as number, currency: o.currency as string, period: o.period as 'year' | 'day' | 'hour', billableDaysPerYear: o.billableDaysPerYear, hoursPerDay: o.hoursPerDay }));
    return { offers, comparison: compareOffers(comparable) };
  }

  async createOffer(userId: string, input: CreateOfferInput): Promise<CareerOffer> {
    this.ensureEnabled();
    if (input.applicationLinkId) {
      const link = await this.deps.repository.getApplicationLink(userId, input.applicationLinkId);
      if (!link) throw new BadRequestException('Unknown application link');
    }
    const now = this.now();
    const offer: CareerOffer = {
      id: this.deps.newId(),
      userId,
      applicationLinkId: input.applicationLinkId,
      employer: input.employer,
      role: input.role,
      amount: input.amount,
      currency: input.currency,
      period: input.period,
      billableDaysPerYear: input.billableDaysPerYear,
      hoursPerDay: input.hoursPerDay,
      employmentType: input.employmentType,
      startDate: input.startDate,
      expiresAt: input.expiresAt,
      status: 'received',
      notes: input.notes,
      valuesStated: input.valuesStated ?? true,
      createdAt: now,
      updatedAt: now,
    };
    await this.deps.repository.saveOffer(offer);
    await this.emit(userId, 'career.offer_recorded', { status: offer.status });
    return offer;
  }

  async updateOffer(userId: string, id: string, input: UpdateOfferInput): Promise<CareerOffer> {
    this.ensureEnabled();
    const existing = await this.deps.repository.getOffer(userId, id);
    if (!existing) throw new NotFoundException('Not found');
    const next: CareerOffer = {
      ...existing,
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.amount !== undefined ? { amount: input.amount } : {}),
      ...(input.currency !== undefined ? { currency: input.currency } : {}),
      ...(input.period !== undefined ? { period: input.period } : {}),
      ...(input.billableDaysPerYear !== undefined ? { billableDaysPerYear: input.billableDaysPerYear } : {}),
      ...(input.hoursPerDay !== undefined ? { hoursPerDay: input.hoursPerDay } : {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
      updatedAt: this.now(),
    };
    await this.deps.repository.saveOffer(next);
    return next;
  }

  async deleteOffer(userId: string, id: string): Promise<void> {
    this.ensureEnabled();
    const existing = await this.deps.repository.getOffer(userId, id);
    if (!existing) throw new NotFoundException('Not found');
    await this.deps.repository.deleteOffer(userId, id);
  }

  // ----- JH-08 employer watchlist (candidate-entered; NO automated scraping) -------------------

  async listWatches(userId: string): Promise<(EmployerWatch & { signals: EmployerSignal[] })[]> {
    this.ensureEnabled();
    const watches = await this.deps.repository.listWatches(userId);
    return Promise.all(watches.map(async (w) => ({ ...w, signals: await this.deps.repository.listSignals(userId, w.id) })));
  }

  async createWatch(userId: string, input: CreateWatchInput): Promise<EmployerWatch> {
    this.ensureEnabled();
    const campaign = await this.deps.repository.getActiveCampaign(userId);
    if (!campaign) throw new BadRequestException('Start a campaign first');
    const now = this.now();
    const watch: EmployerWatch = {
      id: this.deps.newId(),
      userId,
      campaignId: campaign.id,
      employer: input.employer,
      officialUrl: input.officialUrl,
      status: 'watching',
      notes: input.notes,
      createdAt: now,
      updatedAt: now,
    };
    await this.deps.repository.saveWatch(watch);
    await this.emit(userId, 'career.watch_added', {});
    return watch;
  }

  async deleteWatch(userId: string, id: string): Promise<void> {
    this.ensureEnabled();
    const existing = await this.deps.repository.getWatch(userId, id);
    if (!existing) throw new NotFoundException('Not found');
    await this.deps.repository.deleteWatch(userId, id);
  }

  async addSignal(userId: string, watchId: string, input: CreateSignalInput): Promise<EmployerSignal> {
    this.ensureEnabled();
    const watch = await this.deps.repository.getWatch(userId, watchId);
    if (!watch) throw new NotFoundException('Not found');
    const signal: EmployerSignal = {
      id: this.deps.newId(),
      userId,
      watchId,
      summary: input.summary,
      sourceRef: input.sourceRef,
      observedAt: input.observedAt ?? this.now(),
      confidence: input.confidence ?? 'low',
      createdAt: this.now(),
    };
    await this.deps.repository.saveSignal(signal);
    await this.deps.repository.saveWatch({ ...watch, lastCheckedAt: this.now(), updatedAt: this.now() });
    return signal;
  }

  // ----- JH-17 export (account export calls this; deletion is via repository.deleteUser) ----

  async exportData(userId: string) {
    const [campaigns, revisions, claims, opportunities, links] = await Promise.all([
      this.deps.repository.listCampaigns(userId),
      this.deps.repository.listCvRevisions(userId),
      this.deps.repository.listEvidenceClaims(userId),
      this.deps.repository.listOpportunities(userId),
      this.deps.repository.listApplicationLinks(userId),
    ]);
    const [milestones, contacts, tasks, offers, watches] = await Promise.all([
      this.deps.repository.listMilestones(userId),
      this.deps.repository.listContacts(userId),
      this.deps.repository.listTasks(userId),
      this.deps.repository.listOffers(userId),
      this.deps.repository.listWatches(userId),
    ]);
    const watchlist = await Promise.all(watches.map(async (w) => ({ ...w, signals: await this.deps.repository.listSignals(userId, w.id) })));
    const outcomeFeedback = await this.deps.repository.listOutcomeFeedback(userId);
    return { campaigns, cvRevisions: revisions, evidenceClaims: claims, opportunities, applicationLinks: links, milestones, contacts, tasks, offers, watchlist, outcomeFeedback };
  }
}
