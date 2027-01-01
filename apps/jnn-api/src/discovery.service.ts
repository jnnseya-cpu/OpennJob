import { Inject, Injectable } from '@nestjs/common';
import {
  geodesicDistanceMetres,
  matchesJob,
  searchJobs,
  validateJobSearchQueryV7,
  validatePayPublication,
  validateWorkArrangementStatus,
  ContractError,
  type JobSearchQuery,
  type PublicJobRow,
  type SearchContractType,
  type WorkArrangement,
} from '@jnn/core';
import type { Actor } from './auth';
import { JNN_DEPS } from './auth';
import { requireCapability, requireSameTenant } from './access';
import type { JnnDeps } from './deps';
import { forbidden, notFound, validation } from './errors';
import { appendAudit } from './ledger';
import type {
  AlertFrequency,
  AlertSubscription,
  PublicJobProjection,
  SavedJob,
  SavedSearch,
  WorkArrangementVersion,
} from './discovery-types';

const METRES_PER_MILE = 1609.344;

const CONTRACT_MAP: Record<string, SearchContractType> = {
  Temporary: 'TEMPORARY',
  Permanent: 'PERMANENT',
  'Fixed-term': 'FIXED_TERM',
  'Fixed term': 'FIXED_TERM',
  'Temp-to-perm': 'TEMP_TO_PERM',
};

/** The allowlisted public card returned by discovery — no applicant, tenant or confidential data. */
export interface PublicJobCard {
  jobId: string;
  roleTitle: string;
  summary: string;
  sector: string;
  workArrangement: WorkArrangement;
  contractType: SearchContractType;
  publicArea: string | null;
  remoteTerritory: string;
  distanceMiles: number | null;
  pay: PublicJobProjection['pay'];
  publishedAt: string;
}

/**
 * V6/V7 work arrangement, public projection and candidate discovery (§19). The public search runs
 * over an approved, versioned projection — never the internal job/requisition. A live projection
 * needs BOTH an approved work arrangement (JF01) and an approved public pay projection (R-T104);
 * missing/unapproved pay blocks publication. A search radius is discovery, never eligibility.
 */
@Injectable()
export class DiscoveryService {
  constructor(@Inject(JNN_DEPS) private readonly deps: JnnDeps) {}

  private statusObject(w: WorkArrangementVersion, status: 'REVIEW_PENDING' | 'APPROVED' | 'SUPERSEDED'): Record<string, unknown> {
    return {
      schema_version: 1,
      product_id: 'JNN_R',
      work_pattern_ref: w.id,
      employment_or_job_ref: w.requisitionId,
      actual_employer_ref: w.approvedReviewRef,
      work_arrangement: w.workArrangement,
      base_ref: w.baseRef,
      base_purpose: w.basePurpose,
      remote_territory: w.remoteTerritory,
      attendance_cadence: w.attendanceCadence,
      legally_approved_local_policy: w.legallyApprovedLocalPolicy,
      approved_review_ref: w.approvedReviewRef,
      status,
    };
  }

  async draftWorkArrangement(
    actor: Actor,
    requisitionId: string,
    input: Omit<WorkArrangementVersion, 'id' | 'product' | 'tenantId' | 'requisitionId' | 'status' | 'supersededBy' | 'createdAt' | 'version'>,
  ): Promise<WorkArrangementVersion> {
    requireCapability(actor, 'publication:manage');
    const requisition = requireSameTenant(actor, await this.deps.repo.getRequisition(requisitionId));
    const version: WorkArrangementVersion = {
      id: this.deps.newId('wav'),
      product: 'JNN_R',
      tenantId: requisition.tenantId,
      requisitionId,
      status: 'REVIEW_PENDING',
      supersededBy: null,
      createdAt: this.deps.clock().toISOString(),
      version: 1,
      ...input,
    };
    // Structurally validate the draft (enums, refs); hard base/territory rules apply on approval.
    this.validate(this.statusObject(version, 'REVIEW_PENDING'));
    await this.deps.repo.createWorkArrangementVersion(version);
    await appendAudit(this.deps, { tenantId: requisition.tenantId, actorId: actor.membershipId, action: 'discovery.work_arrangement_drafted', subjectRef: version.id });
    return version;
  }

  async approveWorkArrangement(actor: Actor, id: string): Promise<WorkArrangementVersion> {
    requireCapability(actor, 'publication:manage');
    const version = requireSameTenant(actor, await this.deps.repo.getWorkArrangementVersion(id));
    // Enforce the full contract for an APPROVED arrangement (base/territory/local-policy rules).
    this.validate(this.statusObject(version, 'APPROVED'));
    const prior = await this.deps.repo.findApprovedWorkArrangement(version.requisitionId);
    if (prior && prior.id !== version.id) {
      prior.supersededBy = version.id;
      await this.deps.repo.saveWorkArrangementVersion(prior);
    }
    version.status = 'APPROVED';
    version.version += 1;
    await this.deps.repo.saveWorkArrangementVersion(version);
    await appendAudit(this.deps, { tenantId: version.tenantId, actorId: actor.membershipId, action: 'discovery.work_arrangement_approved', subjectRef: version.id });
    return version;
  }

  async approvePayPublication(actor: Actor, jobId: string, payload: Record<string, unknown>): Promise<{ id: string }> {
    requireCapability(actor, 'finance:manage');
    const job = requireSameTenant(actor, await this.deps.repo.getJob(jobId));
    const validated = this.validatePay({ ...payload, job_ref: jobId });
    const wg = validated.worker_gross;
    const id = this.deps.newId('paypub');
    await this.deps.repo.createPayPublication({
      id,
      product: 'JNN_R',
      tenantId: job.tenantId,
      jobId,
      payload: validated as unknown as Record<string, unknown>,
      pay: { unit: wg.unit, basis: wg.basis, currency: 'GBP', minMinor: wg.min_minor, maxMinor: wg.max_minor },
      createdAt: this.deps.clock().toISOString(),
      version: 1,
    });
    await appendAudit(this.deps, { tenantId: job.tenantId, actorId: actor.membershipId, action: 'discovery.pay_published', subjectRef: id });
    return { id };
  }

  async publishProjection(actor: Actor, jobId: string, input: { sector: string }): Promise<PublicJobProjection> {
    requireCapability(actor, 'job:publish');
    const job = requireSameTenant(actor, await this.deps.repo.getJob(jobId));
    const wa = await this.deps.repo.findApprovedWorkArrangement(job.requisitionId);
    if (!wa) throw validation('approve a work arrangement before publishing the public projection');
    const pay = await this.deps.repo.findPayPublication(jobId);
    if (!pay) throw validation('approved pay must be published before a live projection (R-T104)');
    const contractType = CONTRACT_MAP[job.contractType];
    if (!contractType) throw validation(`contract type ${job.contractType} is not a public category`);
    const now = this.deps.clock().toISOString();
    const existing = await this.deps.repo.findProjectionByJob(jobId);
    const projection: PublicJobProjection = {
      id: existing?.id ?? this.deps.newId('proj'),
      product: 'JNN_R',
      tenantId: job.tenantId,
      jobId,
      requisitionId: job.requisitionId,
      roleTitle: job.roleTitle,
      summary: job.summary,
      sector: input.sector,
      workArrangement: wa.workArrangement,
      contractType,
      publicAreaToken: wa.publicAreaToken,
      baseLat: wa.baseLat,
      baseLon: wa.baseLon,
      approvedBase: wa.baseRef !== null,
      remoteTerritory: wa.remoteTerritory ?? 'GB',
      territory: wa.remoteTerritory ?? 'GB',
      pay: pay.pay,
      status: 'PUBLISHED',
      publishedAt: existing?.publishedAt ?? now,
      updatedAt: now,
      version: (existing?.version ?? 0) + 1,
    };
    if (existing) await this.deps.repo.savePublicJobProjection(projection);
    else await this.deps.repo.createPublicJobProjection(projection);
    await appendAudit(this.deps, { tenantId: job.tenantId, actorId: actor.membershipId, action: 'discovery.projection_published', subjectRef: projection.id });
    return projection;
  }

  async closeProjection(actor: Actor, jobId: string): Promise<void> {
    requireCapability(actor, 'job:publish');
    const projection = await this.deps.repo.findProjectionByJob(jobId);
    if (!projection) throw notFound('no projection for this job');
    requireSameTenant(actor, projection);
    projection.status = 'CLOSED';
    projection.updatedAt = this.deps.clock().toISOString();
    projection.version += 1;
    await this.deps.repo.savePublicJobProjection(projection);
  }

  /** Public faceted discovery (no auth). Distance uses the NOT-CONNECTED-by-default geocoder. */
  async search(rawQuery: unknown): Promise<{ jobs: PublicJobCard[]; total: number }> {
    const query = this.validateQuery(rawQuery);
    const projections = await this.deps.repo.listAllPublicProjections();
    const territory = query.locationToken ? (query.locationToken.split('-')[0] ?? 'GB') : 'GB';
    const centre = query.locationToken ? await this.deps.geocode.resolve(query.locationToken) : null;

    const rows: Array<{ row: PublicJobRow; projection: PublicJobProjection }> = projections.map((p) => ({
      row: {
        jobRef: p.jobId,
        workArrangement: p.workArrangement,
        contractType: p.contractType,
        sector: p.sector,
        distanceMiles: this.distanceMiles(p, centre),
        pay: p.pay,
        status: p.status,
        audience: 'PUBLIC',
        territory: p.territory,
        approvedBase: p.approvedBase,
      },
      projection: p,
    }));

    const matchedRefs = new Set(searchJobs(query, rows.map((r) => r.row), { searchCentreTerritory: territory }));
    const jobs = rows
      .filter((r) => matchedRefs.has(r.row.jobRef))
      .map((r) => this.card(r.projection, r.row.distanceMiles))
      .sort((a, b) => a.jobId.localeCompare(b.jobId));
    return { jobs, total: jobs.length };
  }

  /** Facet counts: for each group, count respecting all OTHER groups (JF04). */
  async facets(rawQuery: unknown): Promise<Record<string, Record<string, number>>> {
    const query = this.validateQuery(rawQuery);
    const projections = await this.deps.repo.listAllPublicProjections();
    const territory = query.locationToken ? (query.locationToken.split('-')[0] ?? 'GB') : 'GB';
    const centre = query.locationToken ? await this.deps.geocode.resolve(query.locationToken) : null;
    const toRow = (p: PublicJobProjection): PublicJobRow => ({
      jobRef: p.jobId, workArrangement: p.workArrangement, contractType: p.contractType, sector: p.sector,
      distanceMiles: this.distanceMiles(p, centre), pay: p.pay, status: p.status, audience: 'PUBLIC', territory: p.territory, approvedBase: p.approvedBase,
    });
    const countFor = (drop: keyof JobSearchQuery, key: (p: PublicJobProjection) => string): Record<string, number> => {
      const sub: JobSearchQuery = { ...query };
      delete sub[drop];
      const out: Record<string, number> = {};
      for (const p of projections) if (matchesJob(sub, toRow(p), { searchCentreTerritory: territory })) out[key(p)] = (out[key(p)] ?? 0) + 1;
      return out;
    };
    return {
      workArrangement: countFor('workArrangements', (p) => p.workArrangement),
      contractType: countFor('contractTypes', (p) => p.contractType),
      sector: countFor('sectors', (p) => p.sector),
    };
  }

  // ---- candidate saved items & alerts ----

  async saveJob(actor: Actor, jobId: string): Promise<SavedJob> {
    requireCapability(actor, 'candidate:self');
    const existing = (await this.deps.repo.listSavedJobs(actor.subject)).find((s) => s.jobId === jobId);
    if (existing) return existing;
    const saved: SavedJob = { id: this.deps.newId('savj'), product: 'JNN_R', tenantId: actor.tenantId, subject: actor.subject, jobId, createdAt: this.deps.clock().toISOString() };
    await this.deps.repo.createSavedJob(saved);
    return saved;
  }
  listSavedJobs(actor: Actor): Promise<SavedJob[]> {
    requireCapability(actor, 'candidate:self');
    return this.deps.repo.listSavedJobs(actor.subject);
  }
  async unsaveJob(actor: Actor, jobId: string): Promise<void> {
    requireCapability(actor, 'candidate:self');
    await this.deps.repo.deleteSavedJob(actor.subject, jobId);
  }

  async saveSearch(actor: Actor, rawQuery: unknown): Promise<SavedSearch> {
    requireCapability(actor, 'candidate:self');
    const query = this.validateQuery(rawQuery); // coarse location only; validator rejects a full postcode pattern
    const saved: SavedSearch = {
      id: this.deps.newId('savs'), product: 'JNN_R', tenantId: actor.tenantId, subject: actor.subject,
      query: query as unknown as Record<string, unknown>, createdAt: this.deps.clock().toISOString(),
    };
    await this.deps.repo.createSavedSearch(saved);
    return saved;
  }
  listSavedSearches(actor: Actor): Promise<SavedSearch[]> {
    requireCapability(actor, 'candidate:self');
    return this.deps.repo.listSavedSearches(actor.subject);
  }

  async createAlert(actor: Actor, savedSearchId: string, channel: 'EMAIL' | 'SMS', frequency: AlertFrequency): Promise<AlertSubscription> {
    requireCapability(actor, 'candidate:self');
    const search = await this.deps.repo.getSavedSearch(savedSearchId);
    if (!search || search.subject !== actor.subject) throw forbidden('not your saved search');
    const alert: AlertSubscription = {
      id: this.deps.newId('alrt'), product: 'JNN_R', tenantId: actor.tenantId, subject: actor.subject, savedSearchId,
      channel, frequency, unsubscribeToken: this.deps.newId('unsub'), status: 'ACTIVE', createdAt: this.deps.clock().toISOString(), version: 1,
    };
    await this.deps.repo.createAlertSubscription(alert);
    return alert;
  }
  listAlerts(actor: Actor): Promise<AlertSubscription[]> {
    requireCapability(actor, 'candidate:self');
    return this.deps.repo.listAlertSubscriptions(actor.subject);
  }

  /** One-use opaque unsubscribe (no auth, no personal data). Idempotent. */
  async unsubscribe(token: string): Promise<{ unsubscribed: boolean }> {
    const alert = await this.deps.repo.findAlertByUnsubscribeToken(token);
    if (!alert) return { unsubscribed: false };
    if (alert.status === 'ACTIVE') {
      alert.status = 'UNSUBSCRIBED';
      alert.frequency = 'PAUSED';
      alert.version += 1;
      await this.deps.repo.saveAlertSubscription(alert);
    }
    return { unsubscribed: true };
  }

  // ---- helpers ----

  private distanceMiles(p: PublicJobProjection, centre: { lat: number; lon: number } | null): number | null {
    if (centre === null || p.baseLat === null || p.baseLon === null) return null;
    const metres = geodesicDistanceMetres({ lat: p.baseLat, lon: p.baseLon }, centre);
    if (Number.isNaN(metres)) return null;
    return metres / METRES_PER_MILE;
  }

  private card(p: PublicJobProjection, distanceMiles: number | null): PublicJobCard {
    return {
      jobId: p.jobId, roleTitle: p.roleTitle, summary: p.summary, sector: p.sector, workArrangement: p.workArrangement,
      contractType: p.contractType, publicArea: p.publicAreaToken, remoteTerritory: p.remoteTerritory,
      distanceMiles, pay: p.pay, publishedAt: p.publishedAt,
    };
  }

  private validate(o: Record<string, unknown>): void {
    try {
      validateWorkArrangementStatus(o);
    } catch (e) {
      if (e instanceof ContractError) throw validation(`work arrangement rejected: ${e.message}`);
      throw e;
    }
  }
  private validatePay(o: Record<string, unknown>): ReturnType<typeof validatePayPublication> {
    try {
      return validatePayPublication(o);
    } catch (e) {
      if (e instanceof ContractError) throw validation(`pay publication rejected: ${e.message}`);
      throw e;
    }
  }
  private validateQuery(o: unknown): JobSearchQuery {
    try {
      return validateJobSearchQueryV7(o);
    } catch (e) {
      if (e instanceof ContractError) throw validation(`search query rejected: ${e.message}`);
      throw e;
    }
  }
}
