import type { Admin, Application, DomainEvent, Employer, EmployerJobPost, EmployerPostEntry, Job, Notification, NotificationDelivery, Passport, Profile, ScreeningAnswers, StandingAuthorisation, User } from './types';
import type { NotificationPreferences } from './notifications';
import type { CreditEntry } from './billing';
import { balanceOf } from './billing';
import { postBalanceOf } from './employer-billing';
import type { ApplicationLink, Campaign, CampaignMilestone, CampaignTask, CareerContact, CareerOffer, CvRevision, EmployerSignal, EmployerWatch, EvidenceClaim, OpportunityRecord, OutcomeFeedbackRecord } from './career-types';

/** Thrown by createUser when the email address already has an account. */
export class EmailTakenError extends Error {
  constructor() {
    super('An account with this email address already exists');
    this.name = 'EmailTakenError';
  }
}

/**
 * Persistence port. Two implementations: InMemoryRepository below (the default without
 * DATABASE_URL, and what most tests use) and PostgresRepository in
 * apps/api/src/postgres.repository.ts. Both are held to the same contract by
 * apps/api/test/repository.contract.ts.
 *
 * Everything keyed by userId belongs to that account alone. Jobs are a shared catalogue.
 */
export interface Repository {
  /** Rejects with EmailTakenError when the email is already registered. */
  createUser(user: User): Promise<void>;
  getUserById(id: string): Promise<User | undefined>;
  /** `email` is matched exactly; callers lower-case it first. */
  getUserByEmail(email: string): Promise<User | undefined>;
  /**
   * Removes the account and everything stored for it: profile, passport, applications
   * and events. Returns false when there was no such account. Jobs are not personal data
   * and stay.
   */
  deleteUser(userId: string): Promise<boolean>;
  /** Resolves when the store can be reached; rejects otherwise. Used by GET /health. */
  ping(): Promise<void>;

  getProfile(userId: string): Promise<Profile | undefined>;
  saveProfile(userId: string, profile: Profile): Promise<void>;
  getPassport(userId: string): Promise<Passport | undefined>;
  savePassport(userId: string, passport: Passport): Promise<void>;
  /** Inserts or replaces by job id. Returns how many were new. */
  upsertJobs(jobs: Job[]): Promise<number>;
  listJobs(): Promise<Job[]>;
  getJob(id: string): Promise<Job | undefined>;
  createApplication(application: Application): Promise<void>;
  getApplication(userId: string, id: string): Promise<Application | undefined>;
  updateApplication(application: Application): Promise<void>;
  listApplications(userId: string): Promise<Application[]>;
  appendEvent(event: DomainEvent): Promise<void>;
  listEvents(userId: string): Promise<DomainEvent[]>;

  // ----- notifications (all per user; removed with the account) -----
  saveNotification(notification: Notification): Promise<void>;
  /** Newest first. */
  listNotifications(userId: string, limit?: number): Promise<Notification[]>;
  /** Marks the given ids (or every unread one when ids is undefined) read. Returns how many changed. */
  markNotificationsRead(userId: string, ids: string[] | undefined, at: string): Promise<number>;
  appendDelivery(delivery: NotificationDelivery): Promise<void>;
  /** Newest first. */
  listDeliveries(userId: string, limit?: number): Promise<NotificationDelivery[]>;
  getNotificationPreferences(userId: string): Promise<NotificationPreferences | undefined>;
  saveNotificationPreferences(userId: string, preferences: NotificationPreferences): Promise<void>;

  // ----- accounts: verification, reset, listing -----
  markEmailVerified(userId: string, at: string): Promise<void>;
  updatePasswordHash(userId: string, passwordHash: string): Promise<void>;
  /** Changes the account's e-mail to a new, unverified address. Throws EmailTakenError if another account holds it. */
  updateEmail(userId: string, email: string): Promise<void>;
  /** Every account id, oldest first. For the scheduler. */
  listUserIds(): Promise<string[]>;
  /** Stores a one-time token. Only its SHA-256 is ever stored. */
  saveAuthToken(token: AuthToken): Promise<void>;
  /** Marks an unused, unexpired token of this kind used, atomically. Returns its owner, or undefined. */
  consumeAuthToken(kind: AuthToken['kind'], tokenHash: string, at: string): Promise<string | undefined>;
  /** Marks every unused token of this kind for the user as used. Returns how many. */
  revokeAuthTokens(userId: string, kind: AuthToken['kind'], at: string): Promise<number>;
  /** The owner of a token of this kind that was already used, and when. Undefined if unknown or unused. */
  usedAuthToken(kind: AuthToken['kind'], tokenHash: string): Promise<{ userId: string; usedAt: string } | undefined>;

  // ----- applying -----
  deleteApplication(userId: string, id: string): Promise<boolean>;
  getScreeningAnswers(userId: string): Promise<ScreeningAnswers | undefined>;
  saveScreeningAnswers(userId: string, answers: ScreeningAnswers): Promise<void>;
  getAuthorisation(userId: string): Promise<StandingAuthorisation | undefined>;
  saveAuthorisation(userId: string, authorisation: StandingAuthorisation): Promise<void>;

  // ----- billing (pay-as-you-go credits; OpennJob only) -----
  /** Appends one credit-ledger line. Amounts are integer minor units; the line carries codes only. */
  appendCreditEntry(entry: CreditEntry): Promise<void>;
  /** A person's ledger, newest first; `limit` caps the rows. */
  listCreditEntries(userId: string, limit?: number): Promise<CreditEntry[]>;
  /** A person's balance in minor units (the sum of their ledger). */
  creditBalanceMinor(userId: string): Promise<number>;
  /**
   * The ledger line with this `reference`, if any, across all users. Used to make a gateway
   * top-up idempotent: a replayed payment webhook carries the same provider event id, so the
   * caller skips crediting when this already returns a line. `reference` is a short code, never
   * personal data.
   */
  findCreditEntryByReference(reference: string): Promise<CreditEntry | null>;
  /** Removes a person's whole ledger (account deletion). */
  deleteCreditForUser(userId: string): Promise<void>;

  // ----- OpennJob campaign career campaign (additive, all per user; spec docs/OPENNJOB-CAMPAIGN-SPEC.md) -----
  // Every method is scoped by userId. `save*` inserts or replaces by id. Encrypted free text is
  // handled inside the Postgres implementation; InMemory stores the decrypted domain objects.
  getActiveCampaign(userId: string): Promise<Campaign | undefined>;
  getCampaign(userId: string, id: string): Promise<Campaign | undefined>;
  listCampaigns(userId: string): Promise<Campaign[]>;
  saveCampaign(campaign: Campaign): Promise<void>;

  /** Newest revision first. */
  listCvRevisions(userId: string): Promise<CvRevision[]>;
  getCvRevision(userId: string, id: string): Promise<CvRevision | undefined>;
  findCvRevisionByHash(userId: string, contentHash: string): Promise<CvRevision | undefined>;
  saveCvRevision(revision: CvRevision): Promise<void>;

  listEvidenceClaims(userId: string): Promise<EvidenceClaim[]>;
  getEvidenceClaim(userId: string, claimId: string): Promise<EvidenceClaim | undefined>;
  saveEvidenceClaim(claim: EvidenceClaim): Promise<void>;

  listOpportunities(userId: string): Promise<OpportunityRecord[]>;
  getOpportunity(userId: string, id: string): Promise<OpportunityRecord | undefined>;
  findOpportunityByCanonicalKey(userId: string, campaignId: string, canonicalKey: string): Promise<OpportunityRecord | undefined>;
  saveOpportunity(opportunity: OpportunityRecord): Promise<void>;

  listApplicationLinks(userId: string): Promise<ApplicationLink[]>;
  getApplicationLink(userId: string, id: string): Promise<ApplicationLink | undefined>;
  findApplicationLinkByApplication(userId: string, applicationId: string): Promise<ApplicationLink | undefined>;
  findApplicationLinkByOpportunity(userId: string, opportunityId: string): Promise<ApplicationLink | undefined>;
  saveApplicationLink(link: ApplicationLink): Promise<void>;

  /** All milestones for the user, or just one link's, oldest first. */
  listMilestones(userId: string, applicationLinkId?: string): Promise<CampaignMilestone[]>;
  findMilestoneBySourceEvent(userId: string, sourceEventId: string): Promise<CampaignMilestone | undefined>;
  saveMilestone(milestone: CampaignMilestone): Promise<void>;

  // JH-11 relationship CRM
  listContacts(userId: string): Promise<CareerContact[]>;
  getContact(userId: string, id: string): Promise<CareerContact | undefined>;
  saveContact(contact: CareerContact): Promise<void>;
  deleteContact(userId: string, id: string): Promise<void>;

  // JH-12 follow-up tasks
  listTasks(userId: string): Promise<CampaignTask[]>;
  getTask(userId: string, id: string): Promise<CampaignTask | undefined>;
  findTaskByDedupeKey(userId: string, dedupeKey: string): Promise<CampaignTask | undefined>;
  saveTask(task: CampaignTask): Promise<void>;

  // JH-15 offers
  listOffers(userId: string): Promise<CareerOffer[]>;
  getOffer(userId: string, id: string): Promise<CareerOffer | undefined>;
  saveOffer(offer: CareerOffer): Promise<void>;
  deleteOffer(userId: string, id: string): Promise<void>;

  // JH-08 employer watchlist
  listWatches(userId: string): Promise<EmployerWatch[]>;
  getWatch(userId: string, id: string): Promise<EmployerWatch | undefined>;
  saveWatch(watch: EmployerWatch): Promise<void>;
  deleteWatch(userId: string, id: string): Promise<void>;
  listSignals(userId: string, watchId: string): Promise<EmployerSignal[]>;
  saveSignal(signal: EmployerSignal): Promise<void>;

  // JH-14 outcome feedback
  listOutcomeFeedback(userId: string): Promise<OutcomeFeedbackRecord[]>;
  saveOutcomeFeedback(record: OutcomeFeedbackRecord): Promise<void>;

  /** Removes every career-campaign row for the user (account deletion; InMemory uses it in deleteUser). */
  deleteCareerDataForUser(userId: string): Promise<void>;

  // ----- platform administrators (a separate identity realm; not users, not personal data) -----
  /** Rejects with EmailTakenError when another admin already holds the email. */
  createAdmin(admin: Admin): Promise<void>;
  getAdminById(id: string): Promise<Admin | undefined>;
  /** `email` is matched exactly; callers lower-case it first. */
  getAdminByEmail(email: string): Promise<Admin | undefined>;
  /** Stores the (encrypted) TOTP secret and sets whether MFA is enabled for the admin. */
  setAdminMfa(adminId: string, mfaSecret: string, mfaEnabled: boolean): Promise<void>;
  /** How many admins exist. Used at start-up to decide whether to seed the first admin. */
  countAdmins(): Promise<number>;

  // ----- employer accounts (a separate identity realm; not users, not personal data) -----
  /** Rejects with EmailTakenError when another employer already holds the email. */
  createEmployer(employer: Employer): Promise<void>;
  getEmployerById(id: string): Promise<Employer | undefined>;
  /** `email` is matched exactly; callers lower-case it first. */
  getEmployerByEmail(email: string): Promise<Employer | undefined>;
  /** Marks the employer's e-mail confirmed. */
  setEmployerEmailVerified(employerId: string, verified: boolean): Promise<void>;

  // ----- employer job-posting credits (one credit = one 30-day job post) -----
  /** Appends one post-credit ledger line (integer `posts`, signed). */
  appendEmployerPostEntry(entry: EmployerPostEntry): Promise<void>;
  /** An employer's ledger, newest first; `limit` caps the rows. */
  listEmployerPostEntries(employerId: string, limit?: number): Promise<EmployerPostEntry[]>;
  /** An employer's post-credit balance (the sum of their ledger). */
  employerPostBalance(employerId: string): Promise<number>;
  /**
   * The employer's ledger line with this `reference`, if any. Makes a purchase settlement and the
   * one-time free-post grant idempotent: a replayed webhook or second claim finds the line and skips.
   */
  findEmployerPostEntryByReference(employerId: string, reference: string): Promise<EmployerPostEntry | null>;

  // ----- employer job posts (links a posted job to the employer account) -----
  saveEmployerJobPost(post: EmployerJobPost): Promise<void>;
  /** An employer's posts, newest first. */
  listEmployerJobPosts(employerId: string): Promise<EmployerJobPost[]>;

  // ----- platform (not personal) -----
  getPlatformSetting<T>(key: string): Promise<T | undefined>;
  setPlatformSetting(key: string, value: unknown): Promise<void>;
  /** Records `key` once. true for the first caller, false for every later one (scheduler runs, across instances). */
  claimOnce(key: string, at: string): Promise<boolean>;
  /** Adds one hit to a fixed window and returns the window's count (shared rate limit, NFR-2). */
  hitRateLimit(key: string, windowStart: string): Promise<number>;
  /**
   * DP-5: deletes application records, events, notifications, delivery records, used or expired
   * one-time tokens and rate-limit windows from before the cutoff, for every account. Returns counts.
   */
  purgeBefore(cutoff: string): Promise<Record<string, number>>;
}

export interface AuthToken {
  id: string;
  userId: string;
  /** 'refresh': "Keep me signed in". Used once, replaced on each use, revoked on sign-out and password reset. */
  kind: 'verify-email' | 'reset-password' | 'refresh';
  /** SHA-256 hex of the token sent by e-mail. */
  tokenHash: string;
  expiresAt: string;
  createdAt: string;
}

const clone = <T>(value: T): T => structuredClone(value);

export class InMemoryRepository implements Repository {
  private readonly users = new Map<string, User>();
  private readonly profiles = new Map<string, Profile>();
  private readonly passports = new Map<string, Passport>();
  private readonly jobs = new Map<string, Job>();
  private readonly applications = new Map<string, Application>();
  private readonly events: DomainEvent[] = [];
  private readonly notifications: Notification[] = [];
  private readonly deliveries: NotificationDelivery[] = [];
  private readonly notificationPrefs = new Map<string, NotificationPreferences>();
  private readonly tokens: (AuthToken & { usedAt?: string })[] = [];
  private readonly screening = new Map<string, ScreeningAnswers>();
  private readonly authorisations = new Map<string, StandingAuthorisation>();
  private readonly creditEntries: CreditEntry[] = [];
  private readonly campaigns = new Map<string, Campaign>();
  private readonly cvRevisions = new Map<string, CvRevision>();
  private readonly evidenceClaims = new Map<string, EvidenceClaim>();
  private readonly opportunities = new Map<string, OpportunityRecord>();
  private readonly applicationLinks = new Map<string, ApplicationLink>();
  private readonly milestones: CampaignMilestone[] = [];
  private readonly contacts = new Map<string, CareerContact>();
  private readonly tasks = new Map<string, CampaignTask>();
  private readonly offers = new Map<string, CareerOffer>();
  private readonly watches = new Map<string, EmployerWatch>();
  private readonly signals = new Map<string, EmployerSignal>();
  private readonly outcomeFeedback = new Map<string, OutcomeFeedbackRecord>();
  private readonly admins = new Map<string, Admin>();
  private readonly employers = new Map<string, Employer>();
  private readonly employerPostEntries: EmployerPostEntry[] = [];
  private readonly employerJobPosts = new Map<string, EmployerJobPost>();
  private readonly platform = new Map<string, unknown>();
  private readonly claims = new Set<string>();
  private readonly rateWindows = new Map<string, number>();

  async createUser(user: User) {
    if (this.users.has(user.id)) throw new Error(`User ${user.id} already exists`);
    for (const existing of this.users.values()) if (existing.email === user.email) throw new EmailTakenError();
    this.users.set(user.id, clone(user));
  }
  async getUserById(id: string) {
    const u = this.users.get(id);
    return u ? clone(u) : undefined;
  }
  async getUserByEmail(email: string) {
    for (const u of this.users.values()) if (u.email === email) return clone(u);
    return undefined;
  }
  async deleteUser(userId: string) {
    const existed = this.users.delete(userId);
    this.profiles.delete(userId);
    this.passports.delete(userId);
    for (const [id, a] of this.applications) if (a.userId === userId) this.applications.delete(id);
    for (let i = this.events.length - 1; i >= 0; i -= 1) if (this.events[i]?.userId === userId) this.events.splice(i, 1);
    for (let i = this.notifications.length - 1; i >= 0; i -= 1) if (this.notifications[i]?.userId === userId) this.notifications.splice(i, 1);
    for (let i = this.deliveries.length - 1; i >= 0; i -= 1) if (this.deliveries[i]?.userId === userId) this.deliveries.splice(i, 1);
    this.notificationPrefs.delete(userId);
    for (let i = this.tokens.length - 1; i >= 0; i -= 1) if (this.tokens[i]?.userId === userId) this.tokens.splice(i, 1);
    this.screening.delete(userId);
    this.authorisations.delete(userId);
    for (let i = this.creditEntries.length - 1; i >= 0; i -= 1) if (this.creditEntries[i]?.userId === userId) this.creditEntries.splice(i, 1);
    await this.deleteCareerDataForUser(userId);
    return existed;
  }
  async ping() {
    /* always reachable */
  }
  async getProfile(userId: string) {
    const p = this.profiles.get(userId);
    return p ? clone(p) : undefined;
  }
  async saveProfile(userId: string, profile: Profile) {
    this.profiles.set(userId, clone(profile));
  }
  async getPassport(userId: string) {
    const p = this.passports.get(userId);
    return p ? clone(p) : undefined;
  }
  async savePassport(userId: string, passport: Passport) {
    this.passports.set(userId, clone(passport));
  }
  async upsertJobs(jobs: Job[]) {
    let added = 0;
    for (const job of jobs) {
      if (!this.jobs.has(job.id)) added += 1;
      // A stored job always carries when it was last seen (the Postgres column is NOT NULL); a
      // caller that does not supply one gets the current time, like the database default.
      this.jobs.set(job.id, clone({ ...job, fetchedAt: job.fetchedAt ?? new Date().toISOString() }));
    }
    return added;
  }
  async listJobs() {
    return [...this.jobs.values()].map(clone);
  }
  async getJob(id: string) {
    const j = this.jobs.get(id);
    return j ? clone(j) : undefined;
  }
  async createApplication(application: Application) {
    if (this.applications.has(application.id)) throw new Error(`Application ${application.id} already exists`);
    this.applications.set(application.id, clone(application));
  }
  async getApplication(userId: string, id: string) {
    const a = this.applications.get(id);
    return a && a.userId === userId ? clone(a) : undefined;
  }
  async updateApplication(application: Application) {
    // The owner is part of the key: one account can never overwrite another's application.
    if (this.applications.get(application.id)?.userId !== application.userId) throw new Error(`Application ${application.id} not found`);
    this.applications.set(application.id, clone(application));
  }
  async listApplications(userId: string) {
    return [...this.applications.values()].filter((a) => a.userId === userId).map(clone);
  }
  async appendEvent(event: DomainEvent) {
    this.events.push(clone(event));
  }
  async listEvents(userId: string) {
    return this.events.filter((e) => e.userId === userId).map(clone);
  }
  async saveNotification(n: Notification) {
    this.notifications.push(clone(n));
  }
  async listNotifications(userId: string, limit = 200) {
    return this.notifications.filter((n) => n.userId === userId).reverse().slice(0, limit).map(clone);
  }
  async markNotificationsRead(userId: string, ids: string[] | undefined, at: string) {
    let changed = 0;
    for (const n of this.notifications) {
      if (n.userId !== userId || n.readAt || (ids && !ids.includes(n.id))) continue;
      n.readAt = at;
      changed += 1;
    }
    return changed;
  }
  async appendDelivery(d: NotificationDelivery) {
    this.deliveries.push(clone(d));
  }
  async listDeliveries(userId: string, limit = 200) {
    return this.deliveries.filter((d) => d.userId === userId).reverse().slice(0, limit).map(clone);
  }
  async getNotificationPreferences(userId: string) {
    const p = this.notificationPrefs.get(userId);
    return p ? clone(p) : undefined;
  }
  async saveNotificationPreferences(userId: string, preferences: NotificationPreferences) {
    this.notificationPrefs.set(userId, clone(preferences));
  }
  async markEmailVerified(userId: string, at: string) {
    const u = this.users.get(userId);
    if (u) this.users.set(userId, { ...u, emailVerifiedAt: u.emailVerifiedAt ?? at });
  }
  async updatePasswordHash(userId: string, passwordHash: string) {
    const u = this.users.get(userId);
    if (u) this.users.set(userId, { ...u, passwordHash });
  }
  async updateEmail(userId: string, email: string) {
    const u = this.users.get(userId);
    if (!u) return;
    for (const other of this.users.values()) if (other.id !== userId && other.email === email) throw new EmailTakenError();
    const { emailVerifiedAt: _was, ...rest } = u;
    this.users.set(userId, { ...rest, email });
  }
  async listUserIds() {
    return [...this.users.values()].sort((x, y) => x.createdAt.localeCompare(y.createdAt) || x.id.localeCompare(y.id)).map((u) => u.id);
  }
  async saveAuthToken(token: AuthToken) {
    this.tokens.push(clone(token));
  }
  async consumeAuthToken(kind: AuthToken['kind'], tokenHash: string, at: string) {
    const t = this.tokens.find((x) => x.kind === kind && x.tokenHash === tokenHash && !x.usedAt && x.expiresAt > at);
    if (!t) return undefined;
    t.usedAt = at;
    return t.userId;
  }
  async revokeAuthTokens(userId: string, kind: AuthToken['kind'], at: string) {
    let n = 0;
    for (const t of this.tokens) {
      if (t.userId === userId && t.kind === kind && !t.usedAt) {
        t.usedAt = at;
        n += 1;
      }
    }
    return n;
  }
  async usedAuthToken(kind: AuthToken['kind'], tokenHash: string) {
    const t = this.tokens.find((x) => x.kind === kind && x.tokenHash === tokenHash && x.usedAt);
    return t?.usedAt ? { userId: t.userId, usedAt: t.usedAt } : undefined;
  }
  async deleteApplication(userId: string, id: string) {
    const a = this.applications.get(id);
    if (!a || a.userId !== userId) return false;
    return this.applications.delete(id);
  }
  async getScreeningAnswers(userId: string) {
    const a = this.screening.get(userId);
    return a ? clone(a) : undefined;
  }
  async saveScreeningAnswers(userId: string, answers: ScreeningAnswers) {
    this.screening.set(userId, clone(answers));
  }
  async getAuthorisation(userId: string) {
    const a = this.authorisations.get(userId);
    return a ? clone(a) : undefined;
  }
  async saveAuthorisation(userId: string, authorisation: StandingAuthorisation) {
    this.authorisations.set(userId, clone(authorisation));
  }
  async appendCreditEntry(entry: CreditEntry) {
    this.creditEntries.push(clone(entry));
  }
  async listCreditEntries(userId: string, limit?: number) {
    const mine = this.creditEntries.filter((e) => e.userId === userId).map((e) => clone(e)).reverse();
    return limit === undefined ? mine : mine.slice(0, limit);
  }
  async creditBalanceMinor(userId: string) {
    return balanceOf(this.creditEntries.filter((e) => e.userId === userId));
  }
  async findCreditEntryByReference(reference: string) {
    const found = this.creditEntries.find((e) => e.reference === reference);
    return found ? clone(found) : null;
  }
  async deleteCreditForUser(userId: string) {
    for (let i = this.creditEntries.length - 1; i >= 0; i -= 1) if (this.creditEntries[i]?.userId === userId) this.creditEntries.splice(i, 1);
  }

  // ----- OpennJob campaign career campaign -----
  async getActiveCampaign(userId: string) {
    return [...this.campaigns.values()].find((c) => c.userId === userId && c.status === 'active');
  }
  async getCampaign(userId: string, id: string) {
    const c = this.campaigns.get(id);
    return c && c.userId === userId ? c : undefined;
  }
  async listCampaigns(userId: string) {
    return [...this.campaigns.values()].filter((c) => c.userId === userId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  async saveCampaign(campaign: Campaign) {
    this.campaigns.set(campaign.id, { ...campaign });
  }

  async listCvRevisions(userId: string) {
    return [...this.cvRevisions.values()].filter((r) => r.userId === userId).sort((a, b) => b.revisionNo - a.revisionNo);
  }
  async getCvRevision(userId: string, id: string) {
    const r = this.cvRevisions.get(id);
    return r && r.userId === userId ? r : undefined;
  }
  async findCvRevisionByHash(userId: string, contentHash: string) {
    return [...this.cvRevisions.values()].find((r) => r.userId === userId && r.contentHash === contentHash);
  }
  async saveCvRevision(revision: CvRevision) {
    this.cvRevisions.set(revision.id, { ...revision });
  }

  async listEvidenceClaims(userId: string) {
    return [...this.evidenceClaims.values()].filter((c) => c.userId === userId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  async getEvidenceClaim(userId: string, claimId: string) {
    const c = this.evidenceClaims.get(claimId);
    return c && c.userId === userId ? c : undefined;
  }
  async saveEvidenceClaim(claim: EvidenceClaim) {
    this.evidenceClaims.set(claim.claimId, { ...claim, value: { ...claim.value } });
  }

  async listOpportunities(userId: string) {
    return [...this.opportunities.values()].filter((o) => o.userId === userId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async getOpportunity(userId: string, id: string) {
    const o = this.opportunities.get(id);
    return o && o.userId === userId ? o : undefined;
  }
  async findOpportunityByCanonicalKey(userId: string, campaignId: string, canonicalKey: string) {
    return [...this.opportunities.values()].find((o) => o.userId === userId && o.campaignId === campaignId && o.canonicalKey === canonicalKey);
  }
  async saveOpportunity(opportunity: OpportunityRecord) {
    this.opportunities.set(opportunity.id, { ...opportunity, snapshot: { ...opportunity.snapshot } });
  }

  async listApplicationLinks(userId: string) {
    return [...this.applicationLinks.values()].filter((l) => l.userId === userId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  async getApplicationLink(userId: string, id: string) {
    const l = this.applicationLinks.get(id);
    return l && l.userId === userId ? l : undefined;
  }
  async findApplicationLinkByApplication(userId: string, applicationId: string) {
    return [...this.applicationLinks.values()].find((l) => l.userId === userId && l.applicationId === applicationId);
  }
  async findApplicationLinkByOpportunity(userId: string, opportunityId: string) {
    return [...this.applicationLinks.values()].find((l) => l.userId === userId && l.opportunityId === opportunityId);
  }
  async saveApplicationLink(link: ApplicationLink) {
    this.applicationLinks.set(link.id, { ...link });
  }

  async listMilestones(userId: string, applicationLinkId?: string) {
    return this.milestones
      .filter((m) => m.userId === userId && (applicationLinkId === undefined || m.applicationLinkId === applicationLinkId))
      .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  }
  async findMilestoneBySourceEvent(userId: string, sourceEventId: string) {
    return this.milestones.find((m) => m.userId === userId && m.sourceEventId === sourceEventId);
  }
  async saveMilestone(milestone: CampaignMilestone) {
    const i = this.milestones.findIndex((m) => m.id === milestone.id);
    if (i >= 0) this.milestones[i] = { ...milestone };
    else this.milestones.push({ ...milestone });
  }

  async listContacts(userId: string) {
    return [...this.contacts.values()].filter((c) => c.userId === userId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  async getContact(userId: string, id: string) {
    const c = this.contacts.get(id);
    return c && c.userId === userId ? c : undefined;
  }
  async saveContact(contact: CareerContact) {
    this.contacts.set(contact.id, { ...contact, opportunityIds: [...contact.opportunityIds] });
  }
  async deleteContact(userId: string, id: string) {
    const c = this.contacts.get(id);
    if (c && c.userId === userId) this.contacts.delete(id);
  }

  async listTasks(userId: string) {
    return [...this.tasks.values()].filter((t) => t.userId === userId).sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  }
  async getTask(userId: string, id: string) {
    const t = this.tasks.get(id);
    return t && t.userId === userId ? t : undefined;
  }
  async findTaskByDedupeKey(userId: string, dedupeKey: string) {
    return [...this.tasks.values()].find((t) => t.userId === userId && t.dedupeKey === dedupeKey);
  }
  async saveTask(task: CampaignTask) {
    this.tasks.set(task.id, { ...task });
  }

  async listOffers(userId: string) {
    return [...this.offers.values()].filter((o) => o.userId === userId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  async getOffer(userId: string, id: string) {
    const o = this.offers.get(id);
    return o && o.userId === userId ? o : undefined;
  }
  async saveOffer(offer: CareerOffer) {
    this.offers.set(offer.id, { ...offer });
  }
  async deleteOffer(userId: string, id: string) {
    const o = this.offers.get(id);
    if (o && o.userId === userId) this.offers.delete(id);
  }

  async listWatches(userId: string) {
    return [...this.watches.values()].filter((w) => w.userId === userId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  async getWatch(userId: string, id: string) {
    const w = this.watches.get(id);
    return w && w.userId === userId ? w : undefined;
  }
  async saveWatch(watch: EmployerWatch) {
    this.watches.set(watch.id, { ...watch });
  }
  async deleteWatch(userId: string, id: string) {
    const w = this.watches.get(id);
    if (w && w.userId === userId) {
      this.watches.delete(id);
      for (const [sid, s] of this.signals) if (s.watchId === id) this.signals.delete(sid);
    }
  }
  async listSignals(userId: string, watchId: string) {
    return [...this.signals.values()].filter((s) => s.userId === userId && s.watchId === watchId).sort((a, b) => a.observedAt.localeCompare(b.observedAt));
  }
  async saveSignal(signal: EmployerSignal) {
    this.signals.set(signal.id, { ...signal });
  }
  async listOutcomeFeedback(userId: string) {
    return [...this.outcomeFeedback.values()].filter((r) => r.userId === userId).sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
  }
  async saveOutcomeFeedback(record: OutcomeFeedbackRecord) {
    this.outcomeFeedback.set(record.id, { ...record });
  }

  async deleteCareerDataForUser(userId: string) {
    for (const [id, c] of this.campaigns) if (c.userId === userId) this.campaigns.delete(id);
    for (const [id, r] of this.cvRevisions) if (r.userId === userId) this.cvRevisions.delete(id);
    for (const [id, c] of this.evidenceClaims) if (c.userId === userId) this.evidenceClaims.delete(id);
    for (const [id, o] of this.opportunities) if (o.userId === userId) this.opportunities.delete(id);
    for (const [id, l] of this.applicationLinks) if (l.userId === userId) this.applicationLinks.delete(id);
    for (let i = this.milestones.length - 1; i >= 0; i -= 1) if (this.milestones[i]?.userId === userId) this.milestones.splice(i, 1);
    for (const [id, c] of this.contacts) if (c.userId === userId) this.contacts.delete(id);
    for (const [id, t] of this.tasks) if (t.userId === userId) this.tasks.delete(id);
    for (const [id, o] of this.offers) if (o.userId === userId) this.offers.delete(id);
    for (const [id, s] of this.signals) if (s.userId === userId) this.signals.delete(id);
    for (const [id, w] of this.watches) if (w.userId === userId) this.watches.delete(id);
    for (const [id, r] of this.outcomeFeedback) if (r.userId === userId) this.outcomeFeedback.delete(id);
  }

  async createAdmin(admin: Admin) {
    if (this.admins.has(admin.id)) throw new Error(`Admin ${admin.id} already exists`);
    for (const existing of this.admins.values()) if (existing.email === admin.email) throw new EmailTakenError();
    this.admins.set(admin.id, clone(admin));
  }
  async getAdminById(id: string) {
    const a = this.admins.get(id);
    return a ? clone(a) : undefined;
  }
  async getAdminByEmail(email: string) {
    for (const a of this.admins.values()) if (a.email === email) return clone(a);
    return undefined;
  }
  async setAdminMfa(adminId: string, mfaSecret: string, mfaEnabled: boolean) {
    const a = this.admins.get(adminId);
    if (!a) throw new Error(`Admin ${adminId} not found`);
    this.admins.set(adminId, { ...a, mfaSecret, mfaEnabled });
  }
  async countAdmins() {
    return this.admins.size;
  }

  async createEmployer(employer: Employer) {
    if (this.employers.has(employer.id)) throw new Error(`Employer ${employer.id} already exists`);
    for (const existing of this.employers.values()) if (existing.email === employer.email) throw new EmailTakenError();
    this.employers.set(employer.id, clone(employer));
  }
  async getEmployerById(id: string) {
    const e = this.employers.get(id);
    return e ? clone(e) : undefined;
  }
  async getEmployerByEmail(email: string) {
    for (const e of this.employers.values()) if (e.email === email) return clone(e);
    return undefined;
  }
  async setEmployerEmailVerified(employerId: string, verified: boolean) {
    const e = this.employers.get(employerId);
    if (!e) throw new Error(`Employer ${employerId} not found`);
    this.employers.set(employerId, { ...e, emailVerified: verified });
  }
  async appendEmployerPostEntry(entry: EmployerPostEntry) {
    this.employerPostEntries.push(clone(entry));
  }
  async listEmployerPostEntries(employerId: string, limit?: number) {
    const rows = this.employerPostEntries
      .filter((e) => e.employerId === employerId)
      .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
      .map(clone);
    return typeof limit === 'number' ? rows.slice(0, limit) : rows;
  }
  async employerPostBalance(employerId: string) {
    return postBalanceOf(this.employerPostEntries.filter((e) => e.employerId === employerId));
  }
  async findEmployerPostEntryByReference(employerId: string, reference: string) {
    const found = this.employerPostEntries.find((e) => e.employerId === employerId && e.reference === reference);
    return found ? clone(found) : null;
  }
  async saveEmployerJobPost(post: EmployerJobPost) {
    this.employerJobPosts.set(post.id, clone(post));
  }
  async listEmployerJobPosts(employerId: string) {
    return [...this.employerJobPosts.values()]
      .filter((p) => p.employerId === employerId)
      .sort((a, b) => (a.postedAt < b.postedAt ? 1 : a.postedAt > b.postedAt ? -1 : 0))
      .map(clone);
  }

  async getPlatformSetting<T>(key: string) {
    return this.platform.has(key) ? clone(this.platform.get(key) as T) : undefined;
  }
  async setPlatformSetting(key: string, value: unknown) {
    this.platform.set(key, clone(value));
  }
  async claimOnce(key: string) {
    if (this.claims.has(key)) return false;
    this.claims.add(key);
    return true;
  }
  async hitRateLimit(key: string, windowStart: string) {
    const k = `${key}|${windowStart}`;
    const n = (this.rateWindows.get(k) ?? 0) + 1;
    this.rateWindows.set(k, n);
    return n;
  }
  async purgeBefore(cutoff: string) {
    const out = { applications: 0, events: 0, notifications: 0, deliveries: 0, tokens: 0 };
    for (const [id, a] of this.applications) if (a.createdAt < cutoff) (this.applications.delete(id), (out.applications += 1));
    const drop = <T>(list: T[], old: (x: T) => boolean) => {
      let n = 0;
      for (let i = list.length - 1; i >= 0; i -= 1) if (old(list[i] as T)) (list.splice(i, 1), (n += 1));
      return n;
    };
    out.events = drop(this.events, (e) => e.occurredAt < cutoff);
    out.notifications = drop(this.notifications, (n) => n.createdAt < cutoff);
    out.deliveries = drop(this.deliveries, (d) => d.at < cutoff);
    out.tokens = drop(this.tokens, (t) => t.expiresAt < cutoff);
    return out;
  }
}
