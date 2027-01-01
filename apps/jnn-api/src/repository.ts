import type { AuditEntry, IdempotencyRecord, Invitation, OutboxEvent, ProductMembership, Session, Tenant } from './types';
import type {
  AdRevision,
  ClientAccount,
  CompanyProspect,
  Mandate,
  QuoteRequest,
  Requisition,
  RubricVersion,
} from './crm-types';
import type { Application, Job } from './job-types';
import type { Attempt, CriterionMarkRecord, ItemVersion, TestAssignment, TestFormVersion } from './studio-types';
import type { CompositeAssessment, HumanReviewRecord, Interview, InterviewPacket } from './review-types';
import type { Offer, PlacementIntent } from './placement-types';
import type { CommsMessage } from './comms-types';
import type { PrivacyRequest, Challenge } from './privacy-types';
import type { JobBaseVersion, LocalCase, LocalClaim, LocalPolicyVersion } from './local-types';
import type { AuthenticityVerification, IntegrityCase, IntegrityPolicyVersion } from './integrity-types';
import type { FeeGuaranteeCase, PermanentHire, PermanentOffer, PlacementFeeObligation, RoleBlueprintV2, RouteApproval, TransferFeeAssessment } from './permanent-types';
import type { AlertSubscription, PayPublicationRecord, PublicJobProjection, SavedJob, SavedSearch, WorkArrangementVersion } from './discovery-types';

/**
 * Persistence seam for JNN-R. The sandbox uses an in-memory implementation; a PostgreSQL
 * implementation (separate logical database/schema/principal from OpennJob, per §15.3) follows
 * the same interface. All personal-data access is scoped by tenant here and by ownership in the
 * services above (annex §3). This interface is extended by later vertical slices.
 */
export interface JnnRepository {
  // Tenants
  createTenant(tenant: Tenant): Promise<void>;
  getTenant(id: string): Promise<Tenant | undefined>;

  // Memberships
  createMembership(membership: ProductMembership): Promise<void>;
  getMembership(id: string): Promise<ProductMembership | undefined>;
  findMembership(subject: string, tenantId: string): Promise<ProductMembership | undefined>;
  findMembershipsBySubject(subject: string): Promise<ProductMembership[]>;
  saveMembership(membership: ProductMembership): Promise<void>;

  // Invitations
  createInvitation(invitation: Invitation): Promise<void>;
  getInvitationByTokenHash(tokenHash: string): Promise<Invitation | undefined>;
  saveInvitation(invitation: Invitation): Promise<void>;

  // Sessions
  createSession(session: Session): Promise<void>;
  getSession(id: string): Promise<Session | undefined>;
  saveSession(session: Session): Promise<void>;
  revokeSessionsForSubject(subject: string): Promise<number>;

  // Idempotency
  getIdempotency(scopeKey: string): Promise<IdempotencyRecord | undefined>;
  putIdempotency(record: IdempotencyRecord): Promise<void>;

  // Audit
  appendAudit(entry: AuditEntry): Promise<void>;
  listAudit(tenantId: string | null): Promise<AuditEntry[]>;

  // Outbox
  appendOutbox(event: OutboxEvent): Promise<void>;
  listOutbox(tenantId: string): Promise<OutboxEvent[]>;

  // CRM — company prospects
  createProspect(prospect: CompanyProspect): Promise<void>;
  getProspect(id: string): Promise<CompanyProspect | undefined>;
  saveProspect(prospect: CompanyProspect): Promise<void>;
  listProspectsByTenant(tenantId: string): Promise<CompanyProspect[]>;

  // CRM — client accounts
  createClient(client: ClientAccount): Promise<void>;
  getClient(id: string): Promise<ClientAccount | undefined>;
  saveClient(client: ClientAccount): Promise<void>;
  listClientsByTenant(tenantId: string): Promise<ClientAccount[]>;

  // CRM — mandates
  createMandate(mandate: Mandate): Promise<void>;
  getMandate(id: string): Promise<Mandate | undefined>;
  saveMandate(mandate: Mandate): Promise<void>;
  listMandatesByClient(clientId: string): Promise<Mandate[]>;

  // Requisitions
  createRequisition(requisition: Requisition): Promise<void>;
  getRequisition(id: string): Promise<Requisition | undefined>;
  saveRequisition(requisition: Requisition): Promise<void>;
  listRequisitionsByTenant(tenantId: string): Promise<Requisition[]>;

  // Quote requests
  createQuote(quote: QuoteRequest): Promise<void>;
  getQuote(id: string): Promise<QuoteRequest | undefined>;
  saveQuote(quote: QuoteRequest): Promise<void>;
  listQuotesByRequisition(requisitionId: string): Promise<QuoteRequest[]>;

  // Rubric versions
  createRubric(rubric: RubricVersion): Promise<void>;
  getRubric(id: string): Promise<RubricVersion | undefined>;
  saveRubric(rubric: RubricVersion): Promise<void>;
  listRubricsByRequisition(requisitionId: string): Promise<RubricVersion[]>;

  // Ad revisions
  createAdRevision(ad: AdRevision): Promise<void>;
  getAdRevision(id: string): Promise<AdRevision | undefined>;
  listAdRevisionsByRequisition(requisitionId: string): Promise<AdRevision[]>;

  // Jobs
  createJob(job: Job): Promise<void>;
  getJob(id: string): Promise<Job | undefined>;
  saveJob(job: Job): Promise<void>;
  listJobsByTenant(tenantId: string): Promise<Job[]>;
  listLiveJobs(): Promise<Job[]>;
  findJobByRevision(requisitionId: string, frozenHash: string): Promise<Job | undefined>;

  // Applications
  createApplication(application: Application): Promise<void>;
  getApplication(id: string): Promise<Application | undefined>;
  saveApplication(application: Application): Promise<void>;
  listApplicationsBySubject(subject: string): Promise<Application[]>;
  findApplicationBySubjectAndJob(subject: string, jobId: string): Promise<Application | undefined>;
  listApplicationsByJob(jobId: string): Promise<Application[]>;
  listApplicationsByTenant(tenantId: string): Promise<Application[]>;

  // Test Studio: items, forms
  createItem(item: ItemVersion): Promise<void>;
  getItem(id: string): Promise<ItemVersion | undefined>;
  saveItem(item: ItemVersion): Promise<void>;
  listItemsByRequisition(requisitionId: string): Promise<ItemVersion[]>;
  createForm(form: TestFormVersion): Promise<void>;
  getForm(id: string): Promise<TestFormVersion | undefined>;
  saveForm(form: TestFormVersion): Promise<void>;
  listFormsByRequisition(requisitionId: string): Promise<TestFormVersion[]>;

  // Assessment delivery: assignments, attempts
  createAssignment(a: TestAssignment): Promise<void>;
  getAssignment(id: string): Promise<TestAssignment | undefined>;
  saveAssignment(a: TestAssignment): Promise<void>;
  listAssignmentsByApplication(applicationId: string): Promise<TestAssignment[]>;
  createAttempt(a: Attempt): Promise<void>;
  getAttempt(id: string): Promise<Attempt | undefined>;
  saveAttempt(a: Attempt): Promise<void>;
  findAttemptByAssignment(assignmentId: string): Promise<Attempt | undefined>;

  // Marks
  createMark(m: CriterionMarkRecord): Promise<void>;
  getMark(id: string): Promise<CriterionMarkRecord | undefined>;
  listMarksByApplication(applicationId: string): Promise<CriterionMarkRecord[]>;

  // Composite assessments, packets, reviews, interviews
  createAssessment(a: CompositeAssessment): Promise<void>;
  listAssessmentsByApplication(applicationId: string): Promise<CompositeAssessment[]>;
  createPacket(p: InterviewPacket): Promise<void>;
  listPacketsByApplication(applicationId: string): Promise<InterviewPacket[]>;
  getPacket(id: string): Promise<InterviewPacket | undefined>;
  createReview(r: HumanReviewRecord): Promise<void>;
  listReviewsByApplication(applicationId: string): Promise<HumanReviewRecord[]>;
  createInterview(i: Interview): Promise<void>;
  getInterview(id: string): Promise<Interview | undefined>;
  saveInterview(i: Interview): Promise<void>;
  listInterviewsByApplication(applicationId: string): Promise<Interview[]>;

  // Offers, placement intents
  createOffer(o: Offer): Promise<void>;
  getOffer(id: string): Promise<Offer | undefined>;
  saveOffer(o: Offer): Promise<void>;
  findOfferByApplication(applicationId: string): Promise<Offer | undefined>;
  createIntent(i: PlacementIntent): Promise<void>;
  getIntent(id: string): Promise<PlacementIntent | undefined>;
  saveIntent(i: PlacementIntent): Promise<void>;
  findIntentByApplication(applicationId: string): Promise<PlacementIntent | undefined>;

  // Shared comms outbox, privacy requests, assessment challenges
  createCommsMessage(m: CommsMessage): Promise<void>;
  getCommsMessage(id: string): Promise<CommsMessage | undefined>;
  saveCommsMessage(m: CommsMessage): Promise<void>;
  findCommsByIdempotencyKey(tenantId: string, key: string): Promise<CommsMessage | undefined>;
  findCommsByProviderRef(providerRef: string): Promise<CommsMessage | undefined>;
  listCommsByTenant(tenantId: string): Promise<CommsMessage[]>;
  createPrivacyRequest(r: PrivacyRequest): Promise<void>;
  getPrivacyRequest(id: string): Promise<PrivacyRequest | undefined>;
  savePrivacyRequest(r: PrivacyRequest): Promise<void>;
  listPrivacyBySubject(subject: string): Promise<PrivacyRequest[]>;
  listPrivacyByTenant(tenantId: string): Promise<PrivacyRequest[]>;
  createChallenge(c: Challenge): Promise<void>;
  getChallenge(id: string): Promise<Challenge | undefined>;
  saveChallenge(c: Challenge): Promise<void>;
  listChallengesBySubject(subject: string): Promise<Challenge[]>;
  listChallengesByTenant(tenantId: string): Promise<Challenge[]>;

  // Local 30-mile policy (§17)
  createBaseVersion(b: JobBaseVersion): Promise<void>;
  getBaseVersion(id: string): Promise<JobBaseVersion | undefined>;
  saveBaseVersion(b: JobBaseVersion): Promise<void>;
  listBaseVersionsByRequisition(requisitionId: string): Promise<JobBaseVersion[]>;
  createLocalPolicy(p: LocalPolicyVersion): Promise<void>;
  getLocalPolicy(id: string): Promise<LocalPolicyVersion | undefined>;
  listLocalPoliciesByTenant(tenantId: string): Promise<LocalPolicyVersion[]>;
  createLocalClaim(c: LocalClaim): Promise<void>;
  findLocalClaimByApplication(applicationId: string): Promise<LocalClaim | undefined>;
  createLocalCase(c: LocalCase): Promise<void>;
  getLocalCase(id: string): Promise<LocalCase | undefined>;
  saveLocalCase(c: LocalCase): Promise<void>;
  findLocalCaseByApplication(applicationId: string): Promise<LocalCase | undefined>;

  // Assessment integrity (§18)
  createIntegrityPolicy(p: IntegrityPolicyVersion): Promise<void>;
  listIntegrityPoliciesByTenant(tenantId: string): Promise<IntegrityPolicyVersion[]>;
  createIntegrityCase(c: IntegrityCase): Promise<void>;
  getIntegrityCase(id: string): Promise<IntegrityCase | undefined>;
  saveIntegrityCase(c: IntegrityCase): Promise<void>;
  listIntegrityCasesByTenant(tenantId: string): Promise<IntegrityCase[]>;
  createAuthenticityVerification(v: AuthenticityVerification): Promise<void>;
  getAuthenticityVerification(id: string): Promise<AuthenticityVerification | undefined>;
  saveAuthenticityVerification(v: AuthenticityVerification): Promise<void>;

  // Permanent / fixed-term / internal recruitment (§16)
  createRouteApproval(r: RouteApproval): Promise<void>;
  findRouteApproval(requisitionId: string): Promise<RouteApproval | undefined>;
  createRoleBlueprintV2(b: RoleBlueprintV2): Promise<void>;
  findRoleBlueprintV2(requisitionId: string): Promise<RoleBlueprintV2 | undefined>;
  createPermanentOffer(o: PermanentOffer): Promise<void>;
  getPermanentOffer(id: string): Promise<PermanentOffer | undefined>;
  savePermanentOffer(o: PermanentOffer): Promise<void>;
  createPermanentHire(h: PermanentHire): Promise<void>;
  getPermanentHire(id: string): Promise<PermanentHire | undefined>;
  savePermanentHire(h: PermanentHire): Promise<void>;
  findPermanentHireByApplication(applicationId: string): Promise<PermanentHire | undefined>;
  createPlacementFee(f: PlacementFeeObligation): Promise<void>;
  getPlacementFee(id: string): Promise<PlacementFeeObligation | undefined>;
  savePlacementFee(f: PlacementFeeObligation): Promise<void>;
  createFeeGuaranteeCase(c: FeeGuaranteeCase): Promise<void>;
  createTransferFeeAssessment(a: TransferFeeAssessment): Promise<void>;

  // V6/V7 discovery (§19)
  createWorkArrangementVersion(w: WorkArrangementVersion): Promise<void>;
  getWorkArrangementVersion(id: string): Promise<WorkArrangementVersion | undefined>;
  saveWorkArrangementVersion(w: WorkArrangementVersion): Promise<void>;
  findApprovedWorkArrangement(requisitionId: string): Promise<WorkArrangementVersion | undefined>;
  createPayPublication(p: PayPublicationRecord): Promise<void>;
  findPayPublication(jobId: string): Promise<PayPublicationRecord | undefined>;
  createPublicJobProjection(p: PublicJobProjection): Promise<void>;
  getPublicJobProjection(id: string): Promise<PublicJobProjection | undefined>;
  savePublicJobProjection(p: PublicJobProjection): Promise<void>;
  findProjectionByJob(jobId: string): Promise<PublicJobProjection | undefined>;
  listAllPublicProjections(): Promise<PublicJobProjection[]>;
  createSavedJob(s: SavedJob): Promise<void>;
  listSavedJobs(subject: string): Promise<SavedJob[]>;
  deleteSavedJob(subject: string, jobId: string): Promise<void>;
  createSavedSearch(s: SavedSearch): Promise<void>;
  getSavedSearch(id: string): Promise<SavedSearch | undefined>;
  listSavedSearches(subject: string): Promise<SavedSearch[]>;
  createAlertSubscription(a: AlertSubscription): Promise<void>;
  getAlertSubscription(id: string): Promise<AlertSubscription | undefined>;
  saveAlertSubscription(a: AlertSubscription): Promise<void>;
  listAlertSubscriptions(subject: string): Promise<AlertSubscription[]>;
  findAlertByUnsubscribeToken(token: string): Promise<AlertSubscription | undefined>;
}

const clone = <T>(value: T): T => structuredClone(value);

/** In-memory JNN-R persistence. One instance per test / sandbox process. */
export class InMemoryJnnRepository implements JnnRepository {
  private readonly tenants = new Map<string, Tenant>();
  private readonly memberships = new Map<string, ProductMembership>();
  private readonly invitations = new Map<string, Invitation>();
  private readonly sessions = new Map<string, Session>();
  private readonly idempotency = new Map<string, IdempotencyRecord>();
  private readonly audit: AuditEntry[] = [];
  private readonly outbox: OutboxEvent[] = [];

  createTenant(tenant: Tenant): Promise<void> {
    this.tenants.set(tenant.id, clone(tenant));
    return Promise.resolve();
  }
  getTenant(id: string): Promise<Tenant | undefined> {
    const t = this.tenants.get(id);
    return Promise.resolve(t ? clone(t) : undefined);
  }

  createMembership(membership: ProductMembership): Promise<void> {
    this.memberships.set(membership.id, clone(membership));
    return Promise.resolve();
  }
  getMembership(id: string): Promise<ProductMembership | undefined> {
    const m = this.memberships.get(id);
    return Promise.resolve(m ? clone(m) : undefined);
  }
  findMembership(subject: string, tenantId: string): Promise<ProductMembership | undefined> {
    for (const m of this.memberships.values()) {
      if (m.subject === subject && m.tenantId === tenantId) return Promise.resolve(clone(m));
    }
    return Promise.resolve(undefined);
  }
  findMembershipsBySubject(subject: string): Promise<ProductMembership[]> {
    const out: ProductMembership[] = [];
    for (const m of this.memberships.values()) if (m.subject === subject) out.push(clone(m));
    return Promise.resolve(out);
  }
  saveMembership(membership: ProductMembership): Promise<void> {
    this.memberships.set(membership.id, clone(membership));
    return Promise.resolve();
  }

  createInvitation(invitation: Invitation): Promise<void> {
    this.invitations.set(invitation.id, clone(invitation));
    return Promise.resolve();
  }
  getInvitationByTokenHash(tokenHash: string): Promise<Invitation | undefined> {
    for (const i of this.invitations.values()) if (i.tokenHash === tokenHash) return Promise.resolve(clone(i));
    return Promise.resolve(undefined);
  }
  saveInvitation(invitation: Invitation): Promise<void> {
    this.invitations.set(invitation.id, clone(invitation));
    return Promise.resolve();
  }

  createSession(session: Session): Promise<void> {
    this.sessions.set(session.id, clone(session));
    return Promise.resolve();
  }
  getSession(id: string): Promise<Session | undefined> {
    const s = this.sessions.get(id);
    return Promise.resolve(s ? clone(s) : undefined);
  }
  saveSession(session: Session): Promise<void> {
    this.sessions.set(session.id, clone(session));
    return Promise.resolve();
  }
  revokeSessionsForSubject(subject: string): Promise<number> {
    let n = 0;
    for (const s of this.sessions.values()) {
      if (s.subject === subject && !s.revoked) {
        s.revoked = true;
        n += 1;
      }
    }
    return Promise.resolve(n);
  }

  getIdempotency(scopeKey: string): Promise<IdempotencyRecord | undefined> {
    const r = this.idempotency.get(scopeKey);
    return Promise.resolve(r ? clone(r) : undefined);
  }
  putIdempotency(record: IdempotencyRecord): Promise<void> {
    this.idempotency.set(record.scopeKey, clone(record));
    return Promise.resolve();
  }

  appendAudit(entry: AuditEntry): Promise<void> {
    this.audit.push(clone(entry));
    return Promise.resolve();
  }
  listAudit(tenantId: string | null): Promise<AuditEntry[]> {
    return Promise.resolve(this.audit.filter((a) => tenantId === null || a.tenantId === tenantId).map(clone));
  }

  appendOutbox(event: OutboxEvent): Promise<void> {
    this.outbox.push(clone(event));
    return Promise.resolve();
  }
  listOutbox(tenantId: string): Promise<OutboxEvent[]> {
    return Promise.resolve(this.outbox.filter((e) => e.tenantId === tenantId).map(clone));
  }

  private readonly prospects = new Map<string, CompanyProspect>();
  private readonly clients = new Map<string, ClientAccount>();
  private readonly mandates = new Map<string, Mandate>();
  private readonly requisitions = new Map<string, Requisition>();
  private readonly quotes = new Map<string, QuoteRequest>();
  private readonly rubrics = new Map<string, RubricVersion>();
  private readonly adRevisions = new Map<string, AdRevision>();

  private get<T>(map: Map<string, T>, id: string): Promise<T | undefined> {
    const v = map.get(id);
    return Promise.resolve(v ? clone(v) : undefined);
  }
  private put<T extends { id: string }>(map: Map<string, T>, value: T): Promise<void> {
    map.set(value.id, clone(value));
    return Promise.resolve();
  }
  private list<T>(map: Map<string, T>, match: (v: T) => boolean): Promise<T[]> {
    const out: T[] = [];
    for (const v of map.values()) if (match(v)) out.push(clone(v));
    return Promise.resolve(out);
  }

  createProspect = (p: CompanyProspect): Promise<void> => this.put(this.prospects, p);
  getProspect = (id: string): Promise<CompanyProspect | undefined> => this.get(this.prospects, id);
  saveProspect = (p: CompanyProspect): Promise<void> => this.put(this.prospects, p);
  listProspectsByTenant = (tenantId: string): Promise<CompanyProspect[]> => this.list(this.prospects, (p) => p.tenantId === tenantId);

  createClient = (c: ClientAccount): Promise<void> => this.put(this.clients, c);
  getClient = (id: string): Promise<ClientAccount | undefined> => this.get(this.clients, id);
  saveClient = (c: ClientAccount): Promise<void> => this.put(this.clients, c);
  listClientsByTenant = (tenantId: string): Promise<ClientAccount[]> => this.list(this.clients, (c) => c.tenantId === tenantId);

  createMandate = (m: Mandate): Promise<void> => this.put(this.mandates, m);
  getMandate = (id: string): Promise<Mandate | undefined> => this.get(this.mandates, id);
  saveMandate = (m: Mandate): Promise<void> => this.put(this.mandates, m);
  listMandatesByClient = (clientId: string): Promise<Mandate[]> => this.list(this.mandates, (m) => m.clientId === clientId);

  createRequisition = (r: Requisition): Promise<void> => this.put(this.requisitions, r);
  getRequisition = (id: string): Promise<Requisition | undefined> => this.get(this.requisitions, id);
  saveRequisition = (r: Requisition): Promise<void> => this.put(this.requisitions, r);
  listRequisitionsByTenant = (tenantId: string): Promise<Requisition[]> => this.list(this.requisitions, (r) => r.tenantId === tenantId);

  createQuote = (q: QuoteRequest): Promise<void> => this.put(this.quotes, q);
  getQuote = (id: string): Promise<QuoteRequest | undefined> => this.get(this.quotes, id);
  saveQuote = (q: QuoteRequest): Promise<void> => this.put(this.quotes, q);
  listQuotesByRequisition = (requisitionId: string): Promise<QuoteRequest[]> => this.list(this.quotes, (q) => q.requisitionId === requisitionId);

  createRubric = (r: RubricVersion): Promise<void> => this.put(this.rubrics, r);
  getRubric = (id: string): Promise<RubricVersion | undefined> => this.get(this.rubrics, id);
  saveRubric = (r: RubricVersion): Promise<void> => this.put(this.rubrics, r);
  listRubricsByRequisition = (requisitionId: string): Promise<RubricVersion[]> => this.list(this.rubrics, (r) => r.requisitionId === requisitionId);

  createAdRevision = (a: AdRevision): Promise<void> => this.put(this.adRevisions, a);
  getAdRevision = (id: string): Promise<AdRevision | undefined> => this.get(this.adRevisions, id);
  listAdRevisionsByRequisition = (requisitionId: string): Promise<AdRevision[]> => this.list(this.adRevisions, (a) => a.requisitionId === requisitionId);

  private readonly jobs = new Map<string, Job>();
  private readonly applications = new Map<string, Application>();

  createJob = (j: Job): Promise<void> => this.put(this.jobs, j);
  getJob = (id: string): Promise<Job | undefined> => this.get(this.jobs, id);
  saveJob = (j: Job): Promise<void> => this.put(this.jobs, j);
  listJobsByTenant = (tenantId: string): Promise<Job[]> => this.list(this.jobs, (j) => j.tenantId === tenantId);
  listLiveJobs = (): Promise<Job[]> => this.list(this.jobs, (j) => j.status === 'live');
  findJobByRevision = (requisitionId: string, frozenHash: string): Promise<Job | undefined> =>
    this.list(this.jobs, (j) => j.requisitionId === requisitionId && j.frozenHash === frozenHash).then((xs) => xs[0]);

  createApplication = (a: Application): Promise<void> => this.put(this.applications, a);
  getApplication = (id: string): Promise<Application | undefined> => this.get(this.applications, id);
  saveApplication = (a: Application): Promise<void> => this.put(this.applications, a);
  listApplicationsBySubject = (subject: string): Promise<Application[]> => this.list(this.applications, (a) => a.subject === subject);
  findApplicationBySubjectAndJob = (subject: string, jobId: string): Promise<Application | undefined> =>
    this.list(this.applications, (a) => a.subject === subject && a.jobId === jobId).then((xs) => xs[0]);
  listApplicationsByJob = (jobId: string): Promise<Application[]> => this.list(this.applications, (a) => a.jobId === jobId);
  listApplicationsByTenant = (tenantId: string): Promise<Application[]> => this.list(this.applications, (a) => a.tenantId === tenantId);

  private readonly items = new Map<string, ItemVersion>();
  private readonly forms = new Map<string, TestFormVersion>();
  private readonly assignments = new Map<string, TestAssignment>();
  private readonly attempts = new Map<string, Attempt>();
  private readonly marks = new Map<string, CriterionMarkRecord>();

  createItem = (i: ItemVersion): Promise<void> => this.put(this.items, i);
  getItem = (id: string): Promise<ItemVersion | undefined> => this.get(this.items, id);
  saveItem = (i: ItemVersion): Promise<void> => this.put(this.items, i);
  listItemsByRequisition = (requisitionId: string): Promise<ItemVersion[]> => this.list(this.items, (i) => i.requisitionId === requisitionId);
  createForm = (f: TestFormVersion): Promise<void> => this.put(this.forms, f);
  getForm = (id: string): Promise<TestFormVersion | undefined> => this.get(this.forms, id);
  saveForm = (f: TestFormVersion): Promise<void> => this.put(this.forms, f);
  listFormsByRequisition = (requisitionId: string): Promise<TestFormVersion[]> => this.list(this.forms, (f) => f.requisitionId === requisitionId);

  createAssignment = (a: TestAssignment): Promise<void> => this.put(this.assignments, a);
  getAssignment = (id: string): Promise<TestAssignment | undefined> => this.get(this.assignments, id);
  saveAssignment = (a: TestAssignment): Promise<void> => this.put(this.assignments, a);
  listAssignmentsByApplication = (applicationId: string): Promise<TestAssignment[]> => this.list(this.assignments, (a) => a.applicationId === applicationId);
  createAttempt = (a: Attempt): Promise<void> => this.put(this.attempts, a);
  getAttempt = (id: string): Promise<Attempt | undefined> => this.get(this.attempts, id);
  saveAttempt = (a: Attempt): Promise<void> => this.put(this.attempts, a);
  findAttemptByAssignment = (assignmentId: string): Promise<Attempt | undefined> =>
    this.list(this.attempts, (a) => a.assignmentId === assignmentId).then((xs) => xs[0]);

  createMark = (m: CriterionMarkRecord): Promise<void> => this.put(this.marks, m);
  getMark = (id: string): Promise<CriterionMarkRecord | undefined> => this.get(this.marks, id);
  listMarksByApplication = (applicationId: string): Promise<CriterionMarkRecord[]> => this.list(this.marks, (m) => m.applicationId === applicationId);

  private readonly assessments = new Map<string, CompositeAssessment>();
  private readonly packets = new Map<string, InterviewPacket>();
  private readonly reviews = new Map<string, HumanReviewRecord>();
  private readonly interviews = new Map<string, Interview>();

  createAssessment = (a: CompositeAssessment): Promise<void> => this.put(this.assessments, a);
  listAssessmentsByApplication = (applicationId: string): Promise<CompositeAssessment[]> => this.list(this.assessments, (a) => a.applicationId === applicationId);
  createPacket = (p: InterviewPacket): Promise<void> => this.put(this.packets, p);
  listPacketsByApplication = (applicationId: string): Promise<InterviewPacket[]> => this.list(this.packets, (p) => p.applicationId === applicationId);
  getPacket = (id: string): Promise<InterviewPacket | undefined> => this.get(this.packets, id);
  createReview = (r: HumanReviewRecord): Promise<void> => this.put(this.reviews, r);
  listReviewsByApplication = (applicationId: string): Promise<HumanReviewRecord[]> => this.list(this.reviews, (r) => r.applicationId === applicationId);
  createInterview = (i: Interview): Promise<void> => this.put(this.interviews, i);
  getInterview = (id: string): Promise<Interview | undefined> => this.get(this.interviews, id);
  saveInterview = (i: Interview): Promise<void> => this.put(this.interviews, i);
  listInterviewsByApplication = (applicationId: string): Promise<Interview[]> => this.list(this.interviews, (i) => i.applicationId === applicationId);

  private readonly offers = new Map<string, Offer>();
  private readonly intents = new Map<string, PlacementIntent>();

  createOffer = (o: Offer): Promise<void> => this.put(this.offers, o);
  getOffer = (id: string): Promise<Offer | undefined> => this.get(this.offers, id);
  saveOffer = (o: Offer): Promise<void> => this.put(this.offers, o);
  findOfferByApplication = (applicationId: string): Promise<Offer | undefined> => this.list(this.offers, (o) => o.applicationId === applicationId).then((xs) => xs[0]);
  createIntent = (i: PlacementIntent): Promise<void> => this.put(this.intents, i);
  getIntent = (id: string): Promise<PlacementIntent | undefined> => this.get(this.intents, id);
  saveIntent = (i: PlacementIntent): Promise<void> => this.put(this.intents, i);
  findIntentByApplication = (applicationId: string): Promise<PlacementIntent | undefined> => this.list(this.intents, (i) => i.applicationId === applicationId).then((xs) => xs[0]);

  private readonly commsMessages = new Map<string, CommsMessage>();
  private readonly privacyRequests = new Map<string, PrivacyRequest>();
  private readonly challenges = new Map<string, Challenge>();

  createCommsMessage = (m: CommsMessage): Promise<void> => this.put(this.commsMessages, m);
  getCommsMessage = (id: string): Promise<CommsMessage | undefined> => this.get(this.commsMessages, id);
  saveCommsMessage = (m: CommsMessage): Promise<void> => this.put(this.commsMessages, m);
  findCommsByIdempotencyKey = (tenantId: string, key: string): Promise<CommsMessage | undefined> =>
    this.list(this.commsMessages, (m) => m.tenantId === tenantId && m.idempotencyKey === key).then((xs) => xs[0]);
  findCommsByProviderRef = (providerRef: string): Promise<CommsMessage | undefined> =>
    this.list(this.commsMessages, (m) => m.providerRef === providerRef).then((xs) => xs[0]);
  listCommsByTenant = (tenantId: string): Promise<CommsMessage[]> => this.list(this.commsMessages, (m) => m.tenantId === tenantId);

  createPrivacyRequest = (r: PrivacyRequest): Promise<void> => this.put(this.privacyRequests, r);
  getPrivacyRequest = (id: string): Promise<PrivacyRequest | undefined> => this.get(this.privacyRequests, id);
  savePrivacyRequest = (r: PrivacyRequest): Promise<void> => this.put(this.privacyRequests, r);
  listPrivacyBySubject = (subject: string): Promise<PrivacyRequest[]> => this.list(this.privacyRequests, (r) => r.subject === subject);
  listPrivacyByTenant = (tenantId: string): Promise<PrivacyRequest[]> => this.list(this.privacyRequests, (r) => r.tenantId === tenantId);

  createChallenge = (c: Challenge): Promise<void> => this.put(this.challenges, c);
  getChallenge = (id: string): Promise<Challenge | undefined> => this.get(this.challenges, id);
  saveChallenge = (c: Challenge): Promise<void> => this.put(this.challenges, c);
  listChallengesBySubject = (subject: string): Promise<Challenge[]> => this.list(this.challenges, (c) => c.subject === subject);
  listChallengesByTenant = (tenantId: string): Promise<Challenge[]> => this.list(this.challenges, (c) => c.tenantId === tenantId);

  private readonly baseVersions = new Map<string, JobBaseVersion>();
  private readonly localPolicies = new Map<string, LocalPolicyVersion>();
  private readonly localClaims = new Map<string, LocalClaim>();
  private readonly localCases = new Map<string, LocalCase>();

  createBaseVersion = (b: JobBaseVersion): Promise<void> => this.put(this.baseVersions, b);
  getBaseVersion = (id: string): Promise<JobBaseVersion | undefined> => this.get(this.baseVersions, id);
  saveBaseVersion = (b: JobBaseVersion): Promise<void> => this.put(this.baseVersions, b);
  listBaseVersionsByRequisition = (requisitionId: string): Promise<JobBaseVersion[]> => this.list(this.baseVersions, (b) => b.requisitionId === requisitionId);
  createLocalPolicy = (p: LocalPolicyVersion): Promise<void> => this.put(this.localPolicies, p);
  getLocalPolicy = (id: string): Promise<LocalPolicyVersion | undefined> => this.get(this.localPolicies, id);
  listLocalPoliciesByTenant = (tenantId: string): Promise<LocalPolicyVersion[]> => this.list(this.localPolicies, (p) => p.tenantId === tenantId);
  createLocalClaim = (c: LocalClaim): Promise<void> => this.put(this.localClaims, c);
  findLocalClaimByApplication = (applicationId: string): Promise<LocalClaim | undefined> => this.list(this.localClaims, (c) => c.applicationId === applicationId).then((xs) => xs[xs.length - 1]);
  createLocalCase = (c: LocalCase): Promise<void> => this.put(this.localCases, c);
  getLocalCase = (id: string): Promise<LocalCase | undefined> => this.get(this.localCases, id);
  saveLocalCase = (c: LocalCase): Promise<void> => this.put(this.localCases, c);
  findLocalCaseByApplication = (applicationId: string): Promise<LocalCase | undefined> =>
    this.list(this.localCases, (c) => c.applicationId === applicationId && c.supersededBy === null).then((xs) => xs[xs.length - 1]);

  private readonly integrityPolicies = new Map<string, IntegrityPolicyVersion>();
  private readonly integrityCases = new Map<string, IntegrityCase>();
  private readonly authenticityVerifications = new Map<string, AuthenticityVerification>();

  createIntegrityPolicy = (p: IntegrityPolicyVersion): Promise<void> => this.put(this.integrityPolicies, p);
  listIntegrityPoliciesByTenant = (tenantId: string): Promise<IntegrityPolicyVersion[]> => this.list(this.integrityPolicies, (p) => p.tenantId === tenantId);
  createIntegrityCase = (c: IntegrityCase): Promise<void> => this.put(this.integrityCases, c);
  getIntegrityCase = (id: string): Promise<IntegrityCase | undefined> => this.get(this.integrityCases, id);
  saveIntegrityCase = (c: IntegrityCase): Promise<void> => this.put(this.integrityCases, c);
  listIntegrityCasesByTenant = (tenantId: string): Promise<IntegrityCase[]> => this.list(this.integrityCases, (c) => c.tenantId === tenantId);
  createAuthenticityVerification = (v: AuthenticityVerification): Promise<void> => this.put(this.authenticityVerifications, v);
  getAuthenticityVerification = (id: string): Promise<AuthenticityVerification | undefined> => this.get(this.authenticityVerifications, id);
  saveAuthenticityVerification = (v: AuthenticityVerification): Promise<void> => this.put(this.authenticityVerifications, v);

  private readonly routeApprovals = new Map<string, RouteApproval>();
  private readonly roleBlueprintsV2 = new Map<string, RoleBlueprintV2>();
  private readonly permanentOffers = new Map<string, PermanentOffer>();
  private readonly permanentHires = new Map<string, PermanentHire>();
  private readonly placementFees = new Map<string, PlacementFeeObligation>();
  private readonly feeGuaranteeCases = new Map<string, FeeGuaranteeCase>();
  private readonly transferFeeAssessments = new Map<string, TransferFeeAssessment>();

  createRouteApproval = (r: RouteApproval): Promise<void> => this.put(this.routeApprovals, r);
  findRouteApproval = (requisitionId: string): Promise<RouteApproval | undefined> =>
    this.list(this.routeApprovals, (r) => r.requisitionId === requisitionId).then((xs) => xs[xs.length - 1]);
  createRoleBlueprintV2 = (b: RoleBlueprintV2): Promise<void> => this.put(this.roleBlueprintsV2, b);
  findRoleBlueprintV2 = (requisitionId: string): Promise<RoleBlueprintV2 | undefined> =>
    this.list(this.roleBlueprintsV2, (b) => b.requisitionId === requisitionId).then((xs) => xs[xs.length - 1]);
  createPermanentOffer = (o: PermanentOffer): Promise<void> => this.put(this.permanentOffers, o);
  getPermanentOffer = (id: string): Promise<PermanentOffer | undefined> => this.get(this.permanentOffers, id);
  savePermanentOffer = (o: PermanentOffer): Promise<void> => this.put(this.permanentOffers, o);
  createPermanentHire = (h: PermanentHire): Promise<void> => this.put(this.permanentHires, h);
  getPermanentHire = (id: string): Promise<PermanentHire | undefined> => this.get(this.permanentHires, id);
  savePermanentHire = (h: PermanentHire): Promise<void> => this.put(this.permanentHires, h);
  findPermanentHireByApplication = (applicationId: string): Promise<PermanentHire | undefined> =>
    this.list(this.permanentHires, (h) => h.applicationId === applicationId).then((xs) => xs[xs.length - 1]);
  createPlacementFee = (f: PlacementFeeObligation): Promise<void> => this.put(this.placementFees, f);
  getPlacementFee = (id: string): Promise<PlacementFeeObligation | undefined> => this.get(this.placementFees, id);
  savePlacementFee = (f: PlacementFeeObligation): Promise<void> => this.put(this.placementFees, f);
  createFeeGuaranteeCase = (c: FeeGuaranteeCase): Promise<void> => this.put(this.feeGuaranteeCases, c);
  createTransferFeeAssessment = (a: TransferFeeAssessment): Promise<void> => this.put(this.transferFeeAssessments, a);

  private readonly workArrangements = new Map<string, WorkArrangementVersion>();
  private readonly payPublications = new Map<string, PayPublicationRecord>();
  private readonly projections = new Map<string, PublicJobProjection>();
  private readonly savedJobs = new Map<string, SavedJob>();
  private readonly savedSearches = new Map<string, SavedSearch>();
  private readonly alerts = new Map<string, AlertSubscription>();

  createWorkArrangementVersion = (w: WorkArrangementVersion): Promise<void> => this.put(this.workArrangements, w);
  getWorkArrangementVersion = (id: string): Promise<WorkArrangementVersion | undefined> => this.get(this.workArrangements, id);
  saveWorkArrangementVersion = (w: WorkArrangementVersion): Promise<void> => this.put(this.workArrangements, w);
  findApprovedWorkArrangement = (requisitionId: string): Promise<WorkArrangementVersion | undefined> =>
    this.list(this.workArrangements, (w) => w.requisitionId === requisitionId && w.status === 'APPROVED' && w.supersededBy === null).then((xs) => xs[xs.length - 1]);
  createPayPublication = (p: PayPublicationRecord): Promise<void> => this.put(this.payPublications, p);
  findPayPublication = (jobId: string): Promise<PayPublicationRecord | undefined> =>
    this.list(this.payPublications, (p) => p.jobId === jobId).then((xs) => xs[xs.length - 1]);
  createPublicJobProjection = (p: PublicJobProjection): Promise<void> => this.put(this.projections, p);
  getPublicJobProjection = (id: string): Promise<PublicJobProjection | undefined> => this.get(this.projections, id);
  savePublicJobProjection = (p: PublicJobProjection): Promise<void> => this.put(this.projections, p);
  findProjectionByJob = (jobId: string): Promise<PublicJobProjection | undefined> =>
    this.list(this.projections, (p) => p.jobId === jobId).then((xs) => xs[xs.length - 1]);
  listAllPublicProjections = (): Promise<PublicJobProjection[]> => this.list(this.projections, (p) => p.status === 'PUBLISHED');
  createSavedJob = (s: SavedJob): Promise<void> => this.put(this.savedJobs, s);
  listSavedJobs = (subject: string): Promise<SavedJob[]> => this.list(this.savedJobs, (s) => s.subject === subject);
  deleteSavedJob = async (subject: string, jobId: string): Promise<void> => {
    for (const [k, v] of this.savedJobs) if (v.subject === subject && v.jobId === jobId) this.savedJobs.delete(k);
  };
  createSavedSearch = (s: SavedSearch): Promise<void> => this.put(this.savedSearches, s);
  getSavedSearch = (id: string): Promise<SavedSearch | undefined> => this.get(this.savedSearches, id);
  listSavedSearches = (subject: string): Promise<SavedSearch[]> => this.list(this.savedSearches, (s) => s.subject === subject);
  createAlertSubscription = (a: AlertSubscription): Promise<void> => this.put(this.alerts, a);
  getAlertSubscription = (id: string): Promise<AlertSubscription | undefined> => this.get(this.alerts, id);
  saveAlertSubscription = (a: AlertSubscription): Promise<void> => this.put(this.alerts, a);
  listAlertSubscriptions = (subject: string): Promise<AlertSubscription[]> => this.list(this.alerts, (a) => a.subject === subject);
  findAlertByUnsubscribeToken = (token: string): Promise<AlertSubscription | undefined> =>
    this.list(this.alerts, (a) => a.unsubscribeToken === token).then((xs) => xs[0]);
}
