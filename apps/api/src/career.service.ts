import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  buildPositioning,
  canonicalOpportunityKey,
  deriveFreshness,
  documentAlignment,
  duplicateRelation,
  matchJob,
  preferencesOf,
  qualifyOpportunity,
  vacancyIntelligence,
} from '@opennjob/core';
import type {
  AlignmentReport,
  VacancyIntelligence,
  ApplicationLink,
  Campaign,
  CampaignMilestone,
  ComponentAssessment,
  CvRevision,
  EvidenceClaim,
  MilestoneType,
  OpportunityQualification,
  OpportunityRecord,
  Passport,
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
  MilestoneInput,
  PursueInput,
  SaveRevisionInput,
  UpdateCampaignInput,
  UpdateClaimInput,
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
    return milestone;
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

  // ----- JH-17 export (account export calls this; deletion is via repository.deleteUser) ----

  async exportData(userId: string) {
    const [campaigns, revisions, claims, opportunities, links] = await Promise.all([
      this.deps.repository.listCampaigns(userId),
      this.deps.repository.listCvRevisions(userId),
      this.deps.repository.listEvidenceClaims(userId),
      this.deps.repository.listOpportunities(userId),
      this.deps.repository.listApplicationLinks(userId),
    ]);
    const milestones = await this.deps.repository.listMilestones(userId);
    return { campaigns, cvRevisions: revisions, evidenceClaims: claims, opportunities, applicationLinks: links, milestones };
  }
}
