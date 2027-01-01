import { Pool } from 'pg';
import type { PoolConfig } from 'pg';
import { EmailTakenError, SYSTEM_USER_ID, dedupeKey } from '@opennjob/core';
import type { Admin, Application, AuthToken, CreditEntry, DomainEvent, Employer, EmployerJobPost, EmployerPostEntry, Job, Notification, NotificationDelivery, NotificationPreferences, Passport, Profile, Repository, ScreeningAnswers, StandingAuthorisation, UsageMeter, UsageRecord, UsageTotals, User } from '@opennjob/core';
import type { ApplicationLink, Campaign, CampaignMilestone, CampaignTask, CareerContact, CareerOffer, CvRevision, EmployerSignal, EmployerWatch, EvidenceClaim, OpportunityRecord, OpportunitySnapshot, OutcomeFeedbackRecord } from '@opennjob/core';
import type { FieldCipher } from './crypto';
import { PlaintextCipher } from './crypto';

/** The part of pg's Pool this code uses, so a test can hand in a pool bound to its own schema. */
export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
}

/**
 * DATABASE_URL is a normal PostgreSQL connection string. For Cloud SQL over a unix
 * socket: postgres://USER:PASSWORD@/DBNAME?host=/cloudsql/PROJECT:REGION:INSTANCE
 */
export function createPool(databaseUrl: string, extra: PoolConfig = {}): Pool {
  return new Pool({ connectionString: databaseUrl, max: 10, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000, ...extra });
}

type Row = Record<string, unknown>;
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const json = (v: unknown): string => JSON.stringify(v);
/** Builds an object without the keys whose value is null or undefined (absent optional fields stay absent). */
function present<T extends object>(value: { [K in keyof T]: T[K] | null | undefined }): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) if (v !== null && v !== undefined) out[k] = v;
  return out as T;
}

const userOf = (r: Row): User => ({
  id: r.id as string,
  email: r.email as string,
  passwordHash: r.password_hash as string,
  createdAt: iso(r.created_at),
  acceptedTermsVersion: r.accepted_terms_version as string,
  acceptedPrivacyVersion: r.accepted_privacy_version as string,
  consentAt: iso(r.consent_at),
  ...(r.email_verified_at ? { emailVerifiedAt: iso(r.email_verified_at) } : {}),
});

const jobOf = (r: Row): Job =>
  present<Job>({
    id: r.id as string,
    source: r.source as Job['source'],
    externalId: r.external_id as string,
    title: r.title as string,
    employer: r.employer as string,
    location: r.location as string,
    url: r.url as string,
    applyUrl: r.apply_url as string | null,
    description: r.description as string,
    salaryMin: r.salary_min as number | null,
    salaryMax: r.salary_max as number | null,
    employmentType: r.employment_type as string | null,
    postedAt: r.posted_at as string | null,
    criteria: r.criteria as Job['criteria'],
    criteriaSource: r.criteria_source as Job['criteriaSource'],
    requiresRegistration: r.requires_registration as boolean,
    requiredCredential: r.required_credential as string | null,
    pack: r.pack as Job['pack'] | null,
    country: r.country as string | null,
    city: r.city as string | null,
    region: r.region as Job['region'] | null,
    language: r.language as Job['language'] | null,
    fetchedAt: iso(r.fetched_at),
    origin: r.origin as Job['origin'] | null,
    contractType: r.contract_type as Job['contractType'] | null,
  });

const JOB_COLUMNS = [
  'id', 'source', 'external_id', 'title', 'employer', 'location', 'url', 'apply_url', 'description', 'salary_min', 'salary_max',
  'employment_type', 'posted_at', 'criteria', 'criteria_source', 'requires_registration', 'required_credential', 'pack', 'country',
  'city', 'region', 'language', 'origin', 'fetched_at', 'dedupe_key', 'contract_type',
] as const;

/**
 * PostgreSQL implementation of Repository, over the tables made by db/migrations.
 *
 * Encrypted with the given cipher before they reach the database: profiles.cv_text, the
 * whole passport (passports.data) and applications.statement. Every query that touches
 * personal data carries the user id in its WHERE clause.
 */
export class PostgresRepository implements Repository {
  constructor(
    private readonly db: Queryable,
    private readonly cipher: FieldCipher = new PlaintextCipher(),
  ) {}

  // ----- accounts -------------------------------------------------------------------

  async createUser(user: User): Promise<void> {
    try {
      await this.db.query(
        `INSERT INTO users (id, email, password_hash, created_at, accepted_terms_version, accepted_privacy_version, consent_at, email_verified_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [user.id, user.email, user.passwordHash, user.createdAt, user.acceptedTermsVersion, user.acceptedPrivacyVersion, user.consentAt, user.emailVerifiedAt ?? null],
      );
    } catch (err) {
      const e = err as { code?: string; constraint?: string };
      if (e.code === '23505' && e.constraint === 'users_email_key') throw new EmailTakenError();
      if (e.code === '23505') throw new Error(`User ${user.id} already exists`);
      throw err;
    }
  }

  async getUserById(id: string): Promise<User | undefined> {
    const { rows } = await this.db.query('SELECT * FROM users WHERE id = $1', [id]);
    return rows[0] ? userOf(rows[0]) : undefined;
  }

  async getUserByEmail(email: string): Promise<User | undefined> {
    const { rows } = await this.db.query('SELECT * FROM users WHERE email = $1', [email]);
    return rows[0] ? userOf(rows[0]) : undefined;
  }

  /** profiles, passports, applications, events and usage_records all reference users ON DELETE CASCADE. */
  async deleteUser(userId: string): Promise<boolean> {
    const res = await this.db.query('DELETE FROM users WHERE id = $1', [userId]);
    return (res.rowCount ?? 0) > 0;
  }

  async ping(): Promise<void> {
    await this.db.query('SELECT 1');
  }

  // ----- profile and passport -------------------------------------------------------

  async getProfile(userId: string): Promise<Profile | undefined> {
    const { rows } = await this.db.query('SELECT * FROM profiles WHERE user_id = $1', [userId]);
    const r = rows[0];
    if (!r) return undefined;
    return present<Profile>({
      firstName: r.first_name as string,
      lastName: r.last_name as string,
      email: r.email as string,
      phone: r.phone as string,
      addressLine1: r.address_line1 as string,
      addressLine2: r.address_line2 as string | null,
      city: r.city as string,
      postcode: r.postcode as string,
      cvText: this.cipher.decrypt(r.cv_text as string, `profile.cv:${userId}`),
      preferences: r.preferences as Profile['preferences'] | null,
      avatar: r.avatar ? this.cipher.decrypt(r.avatar as string, `profile.avatar:${userId}`) : null,
      cover: r.cover ? this.cipher.decrypt(r.cover as string, `profile.cover:${userId}`) : null,
    });
  }

  async saveProfile(userId: string, p: Profile): Promise<void> {
    await this.db.query(
      `INSERT INTO profiles (user_id, first_name, last_name, email, phone, address_line1, address_line2, city, postcode, cv_text, preferences, avatar, cover, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now())
       ON CONFLICT (user_id) DO UPDATE SET first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name, email = EXCLUDED.email,
         phone = EXCLUDED.phone, address_line1 = EXCLUDED.address_line1, address_line2 = EXCLUDED.address_line2, city = EXCLUDED.city,
         postcode = EXCLUDED.postcode, cv_text = EXCLUDED.cv_text, preferences = EXCLUDED.preferences, avatar = EXCLUDED.avatar, cover = EXCLUDED.cover, updated_at = now()`,
      [
        userId, p.firstName, p.lastName, p.email, p.phone, p.addressLine1, p.addressLine2 ?? null, p.city, p.postcode,
        this.cipher.encrypt(p.cvText, `profile.cv:${userId}`),
        p.preferences ? json(p.preferences) : null,
        p.avatar ? this.cipher.encrypt(p.avatar, `profile.avatar:${userId}`) : null,
        p.cover ? this.cipher.encrypt(p.cover, `profile.cover:${userId}`) : null,
      ],
    );
  }

  async getPassport(userId: string): Promise<Passport | undefined> {
    const { rows } = await this.db.query('SELECT data FROM passports WHERE user_id = $1', [userId]);
    return rows[0] ? (JSON.parse(this.cipher.decrypt(rows[0].data as string, `passport:${userId}`)) as Passport) : undefined;
  }

  async savePassport(userId: string, passport: Passport): Promise<void> {
    await this.db.query(
      `INSERT INTO passports (user_id, data, updated_at) VALUES ($1, $2, now())
       ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
      [userId, this.cipher.encrypt(json(passport), `passport:${userId}`)],
    );
  }

  // ----- jobs (shared catalogue, not personal data) ---------------------------------

  async upsertJobs(jobs: Job[]): Promise<number> {
    let added = 0;
    const updates = JOB_COLUMNS.filter((c) => c !== 'id').map((c) => `${c} = EXCLUDED.${c}`).join(', ');
    const sql = `INSERT INTO jobs (${JOB_COLUMNS.join(', ')}) VALUES (${JOB_COLUMNS.map((_, i) => `$${i + 1}`).join(', ')})
      ON CONFLICT (id) DO UPDATE SET ${updates} RETURNING (xmax = 0) AS inserted`;
    for (const j of jobs) {
      const { rows } = await this.db.query(sql, [
        j.id, j.source, j.externalId, j.title, j.employer, j.location, j.url, j.applyUrl ?? null, j.description, j.salaryMin ?? null,
        j.salaryMax ?? null, j.employmentType ?? null, j.postedAt ?? null, json(j.criteria), j.criteriaSource, j.requiresRegistration,
        j.requiredCredential ?? null, j.pack ?? null, j.country ?? null, j.city ?? null, j.region ?? null, j.language ?? null,
        j.origin ?? null, j.fetchedAt ?? new Date().toISOString(), dedupeKey(j), j.contractType ?? null,
      ]);
      if (rows[0]?.inserted === true) added += 1;
    }
    return added;
  }

  async listJobs(): Promise<Job[]> {
    const { rows } = await this.db.query('SELECT * FROM jobs ORDER BY id');
    return rows.map(jobOf);
  }

  async getJob(id: string): Promise<Job | undefined> {
    const { rows } = await this.db.query('SELECT * FROM jobs WHERE id = $1', [id]);
    return rows[0] ? jobOf(rows[0]) : undefined;
  }

  // ----- applications ---------------------------------------------------------------

  private applicationOf(r: Row): Application {
    const userId = r.user_id as string;
    const id = r.id as string;
    return present<Application>({
      id,
      userId,
      jobId: r.job_id as string,
      jobTitle: r.job_title as string,
      employer: r.employer as string,
      applyUrl: r.apply_url as string,
      mode: r.mode as Application['mode'],
      status: r.status as Application['status'],
      statement: this.cipher.decrypt(r.statement as string, `application.statement:${userId}:${id}`),
      statementSource: r.statement_source as Application['statementSource'],
      gaps: r.gaps as string[],
      warnings: r.warnings as string[],
      score: r.score as number,
      confirmedFields: r.confirmed_fields as string[],
      createdAt: iso(r.created_at),
      confirmedAt: r.confirmed_at === null ? null : iso(r.confirmed_at),
      submittedAt: r.submitted_at === null ? null : iso(r.submitted_at),
      holdReasons: (r.hold_reasons as string[] | null)?.length ? (r.hold_reasons as string[]) : null,
      dedupeKey: r.dedupe_key as string | null,
      automatic: r.automatic === true ? true : null,
      ...(r.private_data ? (JSON.parse(this.cipher.decrypt(r.private_data as string, `application.private:${userId}:${id}`)) as Partial<Application>) : {}),
    });
  }

  private applicationValues(a: Application): unknown[] {
    return [
      a.id, a.userId, a.jobId, a.jobTitle, a.employer, a.applyUrl, a.mode, a.status,
      this.cipher.encrypt(a.statement, `application.statement:${a.userId}:${a.id}`),
      a.statementSource, json(a.gaps), json(a.warnings), a.score, json(a.confirmedFields), a.createdAt, a.confirmedAt ?? null, a.submittedAt ?? null,
      json(a.holdReasons ?? []), a.dedupeKey ?? null, a.automatic === true, this.privateDataOf(a),
    ];
  }

  /** The tailored CV, trace failures, sent documents, receipt, attempt time, outcome and skip: one encrypted value. */
  private privateDataOf(a: Application): string | null {
    const p: Partial<Application> = {};
    if (a.tailoredCv !== undefined) p.tailoredCv = a.tailoredCv;
    if (a.tailoredCvSource !== undefined) p.tailoredCvSource = a.tailoredCvSource;
    if (a.traceFailures !== undefined) p.traceFailures = a.traceFailures;
    if (a.sentDocuments !== undefined) p.sentDocuments = a.sentDocuments;
    if (a.receipt !== undefined) p.receipt = a.receipt;
    if (a.attemptedAt !== undefined) p.attemptedAt = a.attemptedAt;
    if (a.outcome !== undefined) p.outcome = a.outcome;
    if (a.outcomeAt !== undefined) p.outcomeAt = a.outcomeAt;
    if (a.skippedAt !== undefined) p.skippedAt = a.skippedAt;
    return Object.keys(p).length ? this.cipher.encrypt(JSON.stringify(p), `application.private:${a.userId}:${a.id}`) : null;
  }

  async createApplication(a: Application): Promise<void> {
    try {
      await this.db.query(
        `INSERT INTO applications (id, user_id, job_id, job_title, employer, apply_url, mode, status, statement, statement_source, gaps,
           warnings, score, confirmed_fields, created_at, confirmed_at, submitted_at, hold_reasons, dedupe_key, automatic, private_data)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)`,
        this.applicationValues(a),
      );
    } catch (err) {
      if ((err as { code?: string; constraint?: string }).code === '23505') throw new Error(`Application ${a.id} already exists`);
      throw err;
    }
  }

  async getApplication(userId: string, id: string): Promise<Application | undefined> {
    const { rows } = await this.db.query('SELECT * FROM applications WHERE id = $1 AND user_id = $2', [id, userId]);
    return rows[0] ? this.applicationOf(rows[0]) : undefined;
  }

  async updateApplication(a: Application): Promise<void> {
    // The owner is part of the key: one account can never overwrite another's application.
    const res = await this.db.query(
      `UPDATE applications SET job_id = $3, job_title = $4, employer = $5, apply_url = $6, mode = $7, status = $8, statement = $9,
         statement_source = $10, gaps = $11, warnings = $12, score = $13, confirmed_fields = $14, created_at = $15, confirmed_at = $16,
         submitted_at = $17, hold_reasons = $18, dedupe_key = $19, automatic = $20, private_data = $21
       WHERE id = $1 AND user_id = $2`,
      this.applicationValues(a),
    );
    if ((res.rowCount ?? 0) === 0) throw new Error(`Application ${a.id} not found`);
  }

  async listApplications(userId: string): Promise<Application[]> {
    const { rows } = await this.db.query('SELECT * FROM applications WHERE user_id = $1 ORDER BY seq', [userId]);
    return rows.map((r) => this.applicationOf(r));
  }

  // ----- events ---------------------------------------------------------------------

  async appendEvent(e: DomainEvent): Promise<void> {
    await this.db.query('INSERT INTO events (id, type, user_id, occurred_at, payload) VALUES ($1, $2, $3, $4, $5)', [
      e.id, e.type, e.userId === SYSTEM_USER_ID ? null : e.userId, e.occurredAt, json(e.payload),
    ]);
  }

  async listEvents(userId: string): Promise<DomainEvent[]> {
    const { rows } =
      userId === SYSTEM_USER_ID
        ? await this.db.query('SELECT * FROM events WHERE user_id IS NULL ORDER BY seq')
        : await this.db.query('SELECT * FROM events WHERE user_id = $1 ORDER BY seq', [userId]);
    return rows.map((r) => ({
      id: r.id as string,
      type: r.type as string,
      userId: (r.user_id as string | null) ?? SYSTEM_USER_ID,
      occurredAt: iso(r.occurred_at),
      payload: r.payload as Record<string, unknown>,
    }));
  }

  // ----- accounts: verification, reset, listing -------------------------------------

  async markEmailVerified(userId: string, at: string): Promise<void> {
    await this.db.query('UPDATE users SET email_verified_at = COALESCE(email_verified_at, $2) WHERE id = $1', [userId, at]);
  }

  async updatePasswordHash(userId: string, passwordHash: string): Promise<void> {
    await this.db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [userId, passwordHash]);
  }

  async updateEmail(userId: string, email: string): Promise<void> {
    try {
      await this.db.query('UPDATE users SET email = $2, email_verified_at = NULL WHERE id = $1', [userId, email]);
    } catch (err) {
      if ((err as { code?: string; constraint?: string }).code === '23505') throw new EmailTakenError();
      throw err;
    }
  }

  async listUserIds(): Promise<string[]> {
    const { rows } = await this.db.query('SELECT id FROM users ORDER BY created_at, id');
    return rows.map((r) => r.id as string);
  }

  async saveAuthToken(t: AuthToken): Promise<void> {
    await this.db.query('INSERT INTO auth_tokens (id, user_id, kind, token_hash, expires_at, created_at) VALUES ($1, $2, $3, $4, $5, $6)', [
      t.id, t.userId, t.kind, t.tokenHash, t.expiresAt, t.createdAt,
    ]);
  }

  async consumeAuthToken(kind: AuthToken['kind'], tokenHash: string, at: string): Promise<string | undefined> {
    const { rows } = await this.db.query(
      'UPDATE auth_tokens SET used_at = $3 WHERE kind = $1 AND token_hash = $2 AND used_at IS NULL AND expires_at > $3 RETURNING user_id',
      [kind, tokenHash, at],
    );
    return rows[0] ? (rows[0].user_id as string) : undefined;
  }

  async revokeAuthTokens(userId: string, kind: AuthToken['kind'], at: string): Promise<number> {
    const res = await this.db.query('UPDATE auth_tokens SET used_at = $3 WHERE user_id = $1 AND kind = $2 AND used_at IS NULL', [userId, kind, at]);
    return res.rowCount ?? 0;
  }

  async usedAuthToken(kind: AuthToken['kind'], tokenHash: string): Promise<{ userId: string; usedAt: string } | undefined> {
    const { rows } = await this.db.query('SELECT user_id, used_at FROM auth_tokens WHERE kind = $1 AND token_hash = $2 AND used_at IS NOT NULL LIMIT 1', [kind, tokenHash]);
    const row = rows[0];
    return row ? { userId: row.user_id as string, usedAt: new Date(row.used_at as string).toISOString() } : undefined;
  }

  // ----- applying -------------------------------------------------------------------

  async deleteApplication(userId: string, id: string): Promise<boolean> {
    const res = await this.db.query('DELETE FROM applications WHERE id = $1 AND user_id = $2', [id, userId]);
    return (res.rowCount ?? 0) > 0;
  }

  async getScreeningAnswers(userId: string): Promise<ScreeningAnswers | undefined> {
    const { rows } = await this.db.query('SELECT data FROM screening_answers WHERE user_id = $1', [userId]);
    return rows[0] ? (JSON.parse(this.cipher.decrypt(rows[0].data as string, `screening:${userId}`)) as ScreeningAnswers) : undefined;
  }

  async saveScreeningAnswers(userId: string, answers: ScreeningAnswers): Promise<void> {
    await this.db.query(
      'INSERT INTO screening_answers (user_id, data, updated_at) VALUES ($1, $2, now()) ON CONFLICT (user_id) DO UPDATE SET data = excluded.data, updated_at = now()',
      [userId, this.cipher.encrypt(JSON.stringify(answers), `screening:${userId}`)],
    );
  }

  async getAuthorisation(userId: string): Promise<StandingAuthorisation | undefined> {
    const { rows } = await this.db.query('SELECT data FROM standing_authorisations WHERE user_id = $1', [userId]);
    return rows[0] ? (rows[0].data as StandingAuthorisation) : undefined;
  }

  async saveAuthorisation(userId: string, a: StandingAuthorisation): Promise<void> {
    await this.db.query(
      'INSERT INTO standing_authorisations (user_id, data, updated_at) VALUES ($1, $2, now()) ON CONFLICT (user_id) DO UPDATE SET data = excluded.data, updated_at = now()',
      [userId, json(a)],
    );
  }

  // ----- billing (pay-as-you-go credits) --------------------------------------------

  async appendCreditEntry(entry: CreditEntry): Promise<void> {
    await this.db.query(
      'INSERT INTO credit_entries (id, user_id, kind, amount_minor, currency, reference, at) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [entry.id, entry.userId, entry.kind, entry.amountMinor, entry.currency, entry.reference, entry.at],
    );
  }

  async listCreditEntries(userId: string, limit?: number): Promise<CreditEntry[]> {
    const { rows } = await this.db.query(
      `SELECT id, user_id, kind, amount_minor, currency, reference, at FROM credit_entries WHERE user_id = $1 ORDER BY at DESC, id DESC${limit === undefined ? '' : ' LIMIT $2'}`,
      limit === undefined ? [userId] : [userId, limit],
    );
    return rows.map((r) => ({
      id: r.id as string,
      userId: r.user_id as string,
      kind: r.kind as CreditEntry['kind'],
      amountMinor: Number(r.amount_minor),
      currency: r.currency as string,
      reference: r.reference as string,
      at: iso(r.at),
    }));
  }

  async creditBalanceMinor(userId: string): Promise<number> {
    const { rows } = await this.db.query('SELECT COALESCE(SUM(amount_minor), 0)::bigint AS s FROM credit_entries WHERE user_id = $1', [userId]);
    return Number(rows[0]?.s ?? 0);
  }

  async findCreditEntryByReference(reference: string): Promise<CreditEntry | null> {
    const { rows } = await this.db.query(
      'SELECT id, user_id, kind, amount_minor, currency, reference, at FROM credit_entries WHERE reference = $1 ORDER BY at ASC, id ASC LIMIT 1',
      [reference],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      id: r.id as string,
      userId: r.user_id as string,
      kind: r.kind as CreditEntry['kind'],
      amountMinor: Number(r.amount_minor),
      currency: r.currency as string,
      reference: r.reference as string,
      at: iso(r.at),
    };
  }

  async deleteCreditForUser(userId: string): Promise<void> {
    await this.db.query('DELETE FROM credit_entries WHERE user_id = $1', [userId]);
  }

  // ----- OpennJob campaign career campaign (encrypted free text; non-sensitive metadata in columns) --

  private campaignOf(r: Row): Campaign {
    return {
      id: r.id as string,
      userId: r.user_id as string,
      status: r.status as Campaign['status'],
      goal: r.goal as Campaign['goal'],
      timezone: r.timezone as string,
      workingDays: r.working_days as number[],
      dailyApplicationTarget: Number(r.daily_application_target),
      dailyContactTarget: Number(r.daily_contact_target),
      enabledTasks: r.enabled_tasks as Campaign['enabledTasks'],
      hardConstraints: r.hard_constraints as string[],
      configVersion: Number(r.config_version),
      createdAt: iso(r.created_at),
      updatedAt: iso(r.updated_at),
    };
  }
  async getActiveCampaign(userId: string): Promise<Campaign | undefined> {
    const { rows } = await this.db.query("SELECT * FROM career_campaigns WHERE user_id = $1 AND status = 'active' LIMIT 1", [userId]);
    return rows[0] ? this.campaignOf(rows[0]) : undefined;
  }
  async getCampaign(userId: string, id: string): Promise<Campaign | undefined> {
    const { rows } = await this.db.query('SELECT * FROM career_campaigns WHERE user_id = $1 AND id = $2', [userId, id]);
    return rows[0] ? this.campaignOf(rows[0]) : undefined;
  }
  async listCampaigns(userId: string): Promise<Campaign[]> {
    const { rows } = await this.db.query('SELECT * FROM career_campaigns WHERE user_id = $1 ORDER BY created_at ASC', [userId]);
    return rows.map((r) => this.campaignOf(r));
  }
  async saveCampaign(c: Campaign): Promise<void> {
    await this.db.query(
      `INSERT INTO career_campaigns (id, user_id, status, goal, timezone, working_days, daily_application_target, daily_contact_target, enabled_tasks, hard_constraints, config_version, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       ON CONFLICT (id) DO UPDATE SET status=EXCLUDED.status, goal=EXCLUDED.goal, timezone=EXCLUDED.timezone, working_days=EXCLUDED.working_days,
         daily_application_target=EXCLUDED.daily_application_target, daily_contact_target=EXCLUDED.daily_contact_target, enabled_tasks=EXCLUDED.enabled_tasks,
         hard_constraints=EXCLUDED.hard_constraints, config_version=EXCLUDED.config_version, updated_at=EXCLUDED.updated_at`,
      [c.id, c.userId, c.status, c.goal, c.timezone, json(c.workingDays), c.dailyApplicationTarget, c.dailyContactTarget, json(c.enabledTasks), json(c.hardConstraints), c.configVersion, c.createdAt, c.updatedAt],
    );
  }

  private cvRevisionOf(r: Row): CvRevision {
    const userId = r.user_id as string;
    return present<CvRevision>({
      id: r.id as string,
      userId,
      revisionNo: Number(r.revision_no),
      cvText: this.cipher.decrypt(r.cv_text as string, `career.cv:${userId}:${r.id as string}`),
      contentHash: r.content_hash as string,
      origin: r.origin as CvRevision['origin'],
      sourceLocator: r.source_locator as string | null,
      supersedesId: r.supersedes_id as string | null,
      confirmationState: r.confirmation_state as CvRevision['confirmationState'],
      createdAt: iso(r.created_at),
    });
  }
  async listCvRevisions(userId: string): Promise<CvRevision[]> {
    const { rows } = await this.db.query('SELECT * FROM career_cv_revisions WHERE user_id = $1 ORDER BY revision_no DESC', [userId]);
    return rows.map((r) => this.cvRevisionOf(r));
  }
  async getCvRevision(userId: string, id: string): Promise<CvRevision | undefined> {
    const { rows } = await this.db.query('SELECT * FROM career_cv_revisions WHERE user_id = $1 AND id = $2', [userId, id]);
    return rows[0] ? this.cvRevisionOf(rows[0]) : undefined;
  }
  async findCvRevisionByHash(userId: string, contentHash: string): Promise<CvRevision | undefined> {
    const { rows } = await this.db.query('SELECT * FROM career_cv_revisions WHERE user_id = $1 AND content_hash = $2 LIMIT 1', [userId, contentHash]);
    return rows[0] ? this.cvRevisionOf(rows[0]) : undefined;
  }
  async saveCvRevision(rev: CvRevision): Promise<void> {
    await this.db.query(
      `INSERT INTO career_cv_revisions (id, user_id, revision_no, cv_text, content_hash, origin, source_locator, supersedes_id, confirmation_state, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (id) DO UPDATE SET confirmation_state=EXCLUDED.confirmation_state`,
      [rev.id, rev.userId, rev.revisionNo, this.cipher.encrypt(rev.cvText, `career.cv:${rev.userId}:${rev.id}`), rev.contentHash, rev.origin, rev.sourceLocator ?? null, rev.supersedesId ?? null, rev.confirmationState, rev.createdAt],
    );
  }

  private claimOf(r: Row): EvidenceClaim {
    const userId = r.user_id as string;
    const claimId = r.claim_id as string;
    return present<EvidenceClaim>({
      claimId,
      userId,
      revisionId: r.revision_id as string,
      kind: r.kind as EvidenceClaim['kind'],
      value: JSON.parse(this.cipher.decrypt(r.value as string, `career.claim:${userId}:${claimId}`)) as Record<string, unknown>,
      evidenceSnippet: r.evidence_snippet ? this.cipher.decrypt(r.evidence_snippet as string, `career.claim.snippet:${userId}:${claimId}`) : undefined,
      sourceLocator: r.source_locator as string | null,
      verificationState: r.verification_state as EvidenceClaim['verificationState'],
      confidence: (r.confidence as EvidenceClaim['confidence'] | null) ?? undefined,
      confirmedAt: r.confirmed_at ? iso(r.confirmed_at) : undefined,
      supersedes: r.supersedes as string | null,
      sensitive: r.sensitive as boolean,
      version: Number(r.version),
      createdAt: iso(r.created_at),
      updatedAt: iso(r.updated_at),
    });
  }
  async listEvidenceClaims(userId: string): Promise<EvidenceClaim[]> {
    const { rows } = await this.db.query('SELECT * FROM evidence_claims WHERE user_id = $1 ORDER BY created_at ASC', [userId]);
    return rows.map((r) => this.claimOf(r));
  }
  async getEvidenceClaim(userId: string, claimId: string): Promise<EvidenceClaim | undefined> {
    const { rows } = await this.db.query('SELECT * FROM evidence_claims WHERE user_id = $1 AND claim_id = $2', [userId, claimId]);
    return rows[0] ? this.claimOf(rows[0]) : undefined;
  }
  async saveEvidenceClaim(c: EvidenceClaim): Promise<void> {
    await this.db.query(
      `INSERT INTO evidence_claims (claim_id, user_id, revision_id, kind, value, evidence_snippet, source_locator, verification_state, confidence, confirmed_at, supersedes, sensitive, version, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (claim_id) DO UPDATE SET revision_id=EXCLUDED.revision_id, kind=EXCLUDED.kind, value=EXCLUDED.value, evidence_snippet=EXCLUDED.evidence_snippet,
         source_locator=EXCLUDED.source_locator, verification_state=EXCLUDED.verification_state, confidence=EXCLUDED.confidence, confirmed_at=EXCLUDED.confirmed_at,
         supersedes=EXCLUDED.supersedes, sensitive=EXCLUDED.sensitive, version=EXCLUDED.version, updated_at=EXCLUDED.updated_at`,
      [c.claimId, c.userId, c.revisionId, c.kind, this.cipher.encrypt(json(c.value), `career.claim:${c.userId}:${c.claimId}`), c.evidenceSnippet ? this.cipher.encrypt(c.evidenceSnippet, `career.claim.snippet:${c.userId}:${c.claimId}`) : null, c.sourceLocator ?? null, c.verificationState, c.confidence ?? null, c.confirmedAt ?? null, c.supersedes ?? null, c.sensitive, c.version, c.createdAt, c.updatedAt],
    );
  }

  private opportunityOf(r: Row): OpportunityRecord {
    const userId = r.user_id as string;
    const id = r.id as string;
    const snapshot = JSON.parse(this.cipher.decrypt(r.snapshot as string, `career.opp:${userId}:${id}`)) as OpportunitySnapshot;
    // jobId is a required key that may be null; present() would strip a null, so set it after.
    const rec = present<OpportunityRecord>({
      id,
      userId,
      campaignId: r.campaign_id as string,
      jobId: (r.job_id as string | null) ?? null,
      sourceType: r.source_type as OpportunityRecord['sourceType'],
      sourceRef: r.source_ref as string | null,
      canonicalKey: r.canonical_key as string,
      title: r.title as string,
      employer: r.employer as string,
      location: r.location as string | null,
      agency: r.agency as string | null,
      snapshot,
      postedAt: r.posted_at ? iso(r.posted_at) : undefined,
      closingAt: r.closing_at ? iso(r.closing_at) : undefined,
      firstSeenAt: iso(r.first_seen_at),
      lastVerifiedAt: r.last_verified_at ? iso(r.last_verified_at) : undefined,
      freshness: r.freshness as OpportunityRecord['freshness'],
      status: r.status as OpportunityRecord['status'],
      createdAt: iso(r.created_at),
      updatedAt: iso(r.updated_at),
    });
    rec.jobId = (r.job_id as string | null) ?? null;
    return rec;
  }
  async listOpportunities(userId: string): Promise<OpportunityRecord[]> {
    const { rows } = await this.db.query('SELECT * FROM opportunity_records WHERE user_id = $1 ORDER BY created_at DESC', [userId]);
    return rows.map((r) => this.opportunityOf(r));
  }
  async getOpportunity(userId: string, id: string): Promise<OpportunityRecord | undefined> {
    const { rows } = await this.db.query('SELECT * FROM opportunity_records WHERE user_id = $1 AND id = $2', [userId, id]);
    return rows[0] ? this.opportunityOf(rows[0]) : undefined;
  }
  async findOpportunityByCanonicalKey(userId: string, campaignId: string, canonicalKey: string): Promise<OpportunityRecord | undefined> {
    const { rows } = await this.db.query('SELECT * FROM opportunity_records WHERE user_id = $1 AND campaign_id = $2 AND canonical_key = $3 LIMIT 1', [userId, campaignId, canonicalKey]);
    return rows[0] ? this.opportunityOf(rows[0]) : undefined;
  }
  async saveOpportunity(o: OpportunityRecord): Promise<void> {
    await this.db.query(
      `INSERT INTO opportunity_records (id, user_id, campaign_id, job_id, source_type, source_ref, canonical_key, title, employer, location, agency, snapshot, posted_at, closing_at, first_seen_at, last_verified_at, freshness, status, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
       ON CONFLICT (id) DO UPDATE SET job_id=EXCLUDED.job_id, source_ref=EXCLUDED.source_ref, canonical_key=EXCLUDED.canonical_key, title=EXCLUDED.title, employer=EXCLUDED.employer,
         location=EXCLUDED.location, agency=EXCLUDED.agency, snapshot=EXCLUDED.snapshot, posted_at=EXCLUDED.posted_at, closing_at=EXCLUDED.closing_at, last_verified_at=EXCLUDED.last_verified_at,
         freshness=EXCLUDED.freshness, status=EXCLUDED.status, updated_at=EXCLUDED.updated_at`,
      [o.id, o.userId, o.campaignId, o.jobId, o.sourceType, o.sourceRef ?? null, o.canonicalKey, o.title, o.employer, o.location ?? null, o.agency ?? null, this.cipher.encrypt(json(o.snapshot), `career.opp:${o.userId}:${o.id}`), o.postedAt ?? null, o.closingAt ?? null, o.firstSeenAt, o.lastVerifiedAt ?? null, o.freshness, o.status, o.createdAt, o.updatedAt],
    );
  }

  private linkOf(r: Row): ApplicationLink {
    return {
      id: r.id as string,
      userId: r.user_id as string,
      opportunityId: r.opportunity_id as string,
      applicationId: (r.application_id as string | null) ?? null,
      externalRef: (r.external_ref as string | null) ?? null,
      openingReason: r.opening_reason as string,
      routeType: r.route_type as ApplicationLink['routeType'],
      createdAt: iso(r.created_at),
      updatedAt: iso(r.updated_at),
    };
  }
  async listApplicationLinks(userId: string): Promise<ApplicationLink[]> {
    const { rows } = await this.db.query('SELECT * FROM campaign_application_links WHERE user_id = $1 ORDER BY created_at ASC', [userId]);
    return rows.map((r) => this.linkOf(r));
  }
  async getApplicationLink(userId: string, id: string): Promise<ApplicationLink | undefined> {
    const { rows } = await this.db.query('SELECT * FROM campaign_application_links WHERE user_id = $1 AND id = $2', [userId, id]);
    return rows[0] ? this.linkOf(rows[0]) : undefined;
  }
  async findApplicationLinkByApplication(userId: string, applicationId: string): Promise<ApplicationLink | undefined> {
    const { rows } = await this.db.query('SELECT * FROM campaign_application_links WHERE user_id = $1 AND application_id = $2 LIMIT 1', [userId, applicationId]);
    return rows[0] ? this.linkOf(rows[0]) : undefined;
  }
  async findApplicationLinkByOpportunity(userId: string, opportunityId: string): Promise<ApplicationLink | undefined> {
    const { rows } = await this.db.query('SELECT * FROM campaign_application_links WHERE user_id = $1 AND opportunity_id = $2 LIMIT 1', [userId, opportunityId]);
    return rows[0] ? this.linkOf(rows[0]) : undefined;
  }
  async saveApplicationLink(l: ApplicationLink): Promise<void> {
    await this.db.query(
      `INSERT INTO campaign_application_links (id, user_id, opportunity_id, application_id, external_ref, opening_reason, route_type, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (id) DO UPDATE SET application_id=EXCLUDED.application_id, external_ref=EXCLUDED.external_ref, opening_reason=EXCLUDED.opening_reason, route_type=EXCLUDED.route_type, updated_at=EXCLUDED.updated_at`,
      [l.id, l.userId, l.opportunityId, l.applicationId, l.externalRef, l.openingReason, l.routeType, l.createdAt, l.updatedAt],
    );
  }

  private milestoneOf(r: Row): CampaignMilestone {
    const userId = r.user_id as string;
    const id = r.id as string;
    return present<CampaignMilestone>({
      id,
      userId,
      applicationLinkId: r.application_link_id as string,
      eventType: r.event_type as CampaignMilestone['eventType'],
      occurredAt: iso(r.occurred_at),
      sourceType: r.source_type as CampaignMilestone['sourceType'],
      sourceEventId: r.source_event_id as string | null,
      note: r.note ? this.cipher.decrypt(r.note as string, `career.milestone:${userId}:${id}`) : undefined,
      supersedesId: r.supersedes_id as string | null,
      createdAt: iso(r.created_at),
    });
  }
  async listMilestones(userId: string, applicationLinkId?: string): Promise<CampaignMilestone[]> {
    const { rows } = applicationLinkId === undefined
      ? await this.db.query('SELECT * FROM campaign_milestones WHERE user_id = $1 ORDER BY occurred_at ASC', [userId])
      : await this.db.query('SELECT * FROM campaign_milestones WHERE user_id = $1 AND application_link_id = $2 ORDER BY occurred_at ASC', [userId, applicationLinkId]);
    return rows.map((r) => this.milestoneOf(r));
  }
  async findMilestoneBySourceEvent(userId: string, sourceEventId: string): Promise<CampaignMilestone | undefined> {
    const { rows } = await this.db.query('SELECT * FROM campaign_milestones WHERE user_id = $1 AND source_event_id = $2 LIMIT 1', [userId, sourceEventId]);
    return rows[0] ? this.milestoneOf(rows[0]) : undefined;
  }
  async saveMilestone(m: CampaignMilestone): Promise<void> {
    await this.db.query(
      `INSERT INTO campaign_milestones (id, user_id, application_link_id, event_type, occurred_at, source_type, source_event_id, note, supersedes_id, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (id) DO UPDATE SET event_type=EXCLUDED.event_type, occurred_at=EXCLUDED.occurred_at, note=EXCLUDED.note, supersedes_id=EXCLUDED.supersedes_id`,
      [m.id, m.userId, m.applicationLinkId, m.eventType, m.occurredAt, m.sourceType, m.sourceEventId ?? null, m.note ? this.cipher.encrypt(m.note, `career.milestone:${m.userId}:${m.id}`) : null, m.supersedesId ?? null, m.createdAt],
    );
  }

  // ----- JH-11 relationship CRM -----
  private contactOf(r: Row): CareerContact {
    const userId = r.user_id as string;
    const id = r.id as string;
    return present<CareerContact>({
      id,
      userId,
      name: this.cipher.decrypt(r.name_enc as string, `career.contact:${userId}:${id}`),
      role: r.role as string | null,
      organisation: r.organisation as string | null,
      email: r.email_enc ? this.cipher.decrypt(r.email_enc as string, `career.contact.email:${userId}:${id}`) : undefined,
      link: r.link_enc ? this.cipher.decrypt(r.link_enc as string, `career.contact.link:${userId}:${id}`) : undefined,
      source: r.source as string | null,
      relationshipType: r.relationship_type as CareerContact['relationshipType'],
      confidence: r.confidence as CareerContact['confidence'],
      preferredChannel: r.preferred_channel as string | null,
      lastInteractionAt: r.last_interaction_at ? iso(r.last_interaction_at) : undefined,
      nextActionAt: r.next_action_at ? iso(r.next_action_at) : undefined,
      replyState: r.reply_state as CareerContact['replyState'],
      opportunityIds: (r.opportunity_ids as string[] | null) ?? [],
      notes: r.notes_enc ? this.cipher.decrypt(r.notes_enc as string, `career.contact.notes:${userId}:${id}`) : undefined,
      followUpCount: Number(r.follow_up_count),
      createdAt: iso(r.created_at),
      updatedAt: iso(r.updated_at),
    });
  }
  async listContacts(userId: string): Promise<CareerContact[]> {
    const { rows } = await this.db.query('SELECT * FROM career_contacts WHERE user_id = $1 ORDER BY created_at ASC', [userId]);
    return rows.map((r) => this.contactOf(r));
  }
  async getContact(userId: string, id: string): Promise<CareerContact | undefined> {
    const { rows } = await this.db.query('SELECT * FROM career_contacts WHERE user_id = $1 AND id = $2 LIMIT 1', [userId, id]);
    return rows[0] ? this.contactOf(rows[0]) : undefined;
  }
  async saveContact(c: CareerContact): Promise<void> {
    await this.db.query(
      `INSERT INTO career_contacts (id, user_id, name_enc, role, organisation, email_enc, link_enc, source, relationship_type, confidence, preferred_channel, last_interaction_at, next_action_at, reply_state, opportunity_ids, notes_enc, follow_up_count, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
       ON CONFLICT (id) DO UPDATE SET name_enc=EXCLUDED.name_enc, role=EXCLUDED.role, organisation=EXCLUDED.organisation, email_enc=EXCLUDED.email_enc, link_enc=EXCLUDED.link_enc, source=EXCLUDED.source, relationship_type=EXCLUDED.relationship_type, confidence=EXCLUDED.confidence, preferred_channel=EXCLUDED.preferred_channel, last_interaction_at=EXCLUDED.last_interaction_at, next_action_at=EXCLUDED.next_action_at, reply_state=EXCLUDED.reply_state, opportunity_ids=EXCLUDED.opportunity_ids, notes_enc=EXCLUDED.notes_enc, follow_up_count=EXCLUDED.follow_up_count, updated_at=EXCLUDED.updated_at`,
      [
        c.id, c.userId, this.cipher.encrypt(c.name, `career.contact:${c.userId}:${c.id}`), c.role ?? null, c.organisation ?? null,
        c.email ? this.cipher.encrypt(c.email, `career.contact.email:${c.userId}:${c.id}`) : null,
        c.link ? this.cipher.encrypt(c.link, `career.contact.link:${c.userId}:${c.id}`) : null,
        c.source ?? null, c.relationshipType, c.confidence, c.preferredChannel ?? null, c.lastInteractionAt ?? null, c.nextActionAt ?? null,
        c.replyState, JSON.stringify(c.opportunityIds), c.notes ? this.cipher.encrypt(c.notes, `career.contact.notes:${c.userId}:${c.id}`) : null,
        c.followUpCount, c.createdAt, c.updatedAt,
      ],
    );
  }
  async deleteContact(userId: string, id: string): Promise<void> {
    await this.db.query('DELETE FROM career_contacts WHERE user_id = $1 AND id = $2', [userId, id]);
  }

  // ----- JH-12 follow-up tasks -----
  private taskOf(r: Row): CampaignTask {
    return present<CampaignTask>({
      id: r.id as string,
      userId: r.user_id as string,
      opportunityId: r.opportunity_id as string | null,
      applicationLinkId: r.application_link_id as string | null,
      contactId: r.contact_id as string | null,
      type: r.type as CampaignTask['type'],
      dueAt: iso(r.due_at),
      timezone: r.timezone as string,
      sequenceIndex: Number(r.sequence_index),
      status: r.status as CampaignTask['status'],
      reason: r.reason as string,
      dedupeKey: r.dedupe_key as string | null,
      createdAt: iso(r.created_at),
      updatedAt: iso(r.updated_at),
    });
  }
  async listTasks(userId: string): Promise<CampaignTask[]> {
    const { rows } = await this.db.query('SELECT * FROM career_tasks WHERE user_id = $1 ORDER BY due_at ASC', [userId]);
    return rows.map((r) => this.taskOf(r));
  }
  async getTask(userId: string, id: string): Promise<CampaignTask | undefined> {
    const { rows } = await this.db.query('SELECT * FROM career_tasks WHERE user_id = $1 AND id = $2 LIMIT 1', [userId, id]);
    return rows[0] ? this.taskOf(rows[0]) : undefined;
  }
  async findTaskByDedupeKey(userId: string, key: string): Promise<CampaignTask | undefined> {
    const { rows } = await this.db.query('SELECT * FROM career_tasks WHERE user_id = $1 AND dedupe_key = $2 LIMIT 1', [userId, key]);
    return rows[0] ? this.taskOf(rows[0]) : undefined;
  }
  async saveTask(t: CampaignTask): Promise<void> {
    await this.db.query(
      `INSERT INTO career_tasks (id, user_id, opportunity_id, application_link_id, contact_id, type, due_at, timezone, sequence_index, status, reason, dedupe_key, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       ON CONFLICT (id) DO UPDATE SET type=EXCLUDED.type, due_at=EXCLUDED.due_at, timezone=EXCLUDED.timezone, sequence_index=EXCLUDED.sequence_index, status=EXCLUDED.status, reason=EXCLUDED.reason, dedupe_key=EXCLUDED.dedupe_key, updated_at=EXCLUDED.updated_at`,
      [t.id, t.userId, t.opportunityId ?? null, t.applicationLinkId ?? null, t.contactId ?? null, t.type, t.dueAt, t.timezone, t.sequenceIndex, t.status, t.reason, t.dedupeKey ?? null, t.createdAt, t.updatedAt],
    );
  }

  // ----- JH-15 offers -----
  private offerOf(r: Row): CareerOffer {
    const userId = r.user_id as string;
    const id = r.id as string;
    return present<CareerOffer>({
      id,
      userId,
      applicationLinkId: r.application_link_id as string | null,
      employer: this.cipher.decrypt(r.employer_enc as string, `career.offer.employer:${userId}:${id}`),
      role: this.cipher.decrypt(r.role_enc as string, `career.offer.role:${userId}:${id}`),
      amount: r.amount === null ? undefined : Number(r.amount),
      currency: r.currency as string | null,
      period: r.period as CareerOffer['period'],
      billableDaysPerYear: r.billable_days_per_year === null ? undefined : Number(r.billable_days_per_year),
      hoursPerDay: r.hours_per_day === null ? undefined : Number(r.hours_per_day),
      employmentType: r.employment_type as string | null,
      startDate: r.start_date ? iso(r.start_date) : undefined,
      expiresAt: r.expires_at ? iso(r.expires_at) : undefined,
      status: r.status as CareerOffer['status'],
      notes: r.notes_enc ? this.cipher.decrypt(r.notes_enc as string, `career.offer.notes:${userId}:${id}`) : undefined,
      valuesStated: Boolean(r.values_stated),
      createdAt: iso(r.created_at),
      updatedAt: iso(r.updated_at),
    });
  }
  async listOffers(userId: string): Promise<CareerOffer[]> {
    const { rows } = await this.db.query('SELECT * FROM career_offers WHERE user_id = $1 ORDER BY created_at ASC', [userId]);
    return rows.map((r) => this.offerOf(r));
  }
  async getOffer(userId: string, id: string): Promise<CareerOffer | undefined> {
    const { rows } = await this.db.query('SELECT * FROM career_offers WHERE user_id = $1 AND id = $2 LIMIT 1', [userId, id]);
    return rows[0] ? this.offerOf(rows[0]) : undefined;
  }
  async saveOffer(o: CareerOffer): Promise<void> {
    await this.db.query(
      `INSERT INTO career_offers (id, user_id, application_link_id, employer_enc, role_enc, amount, currency, period, billable_days_per_year, hours_per_day, employment_type, start_date, expires_at, status, notes_enc, values_stated, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
       ON CONFLICT (id) DO UPDATE SET application_link_id=EXCLUDED.application_link_id, employer_enc=EXCLUDED.employer_enc, role_enc=EXCLUDED.role_enc, amount=EXCLUDED.amount, currency=EXCLUDED.currency, period=EXCLUDED.period, billable_days_per_year=EXCLUDED.billable_days_per_year, hours_per_day=EXCLUDED.hours_per_day, employment_type=EXCLUDED.employment_type, start_date=EXCLUDED.start_date, expires_at=EXCLUDED.expires_at, status=EXCLUDED.status, notes_enc=EXCLUDED.notes_enc, values_stated=EXCLUDED.values_stated, updated_at=EXCLUDED.updated_at`,
      [
        o.id, o.userId, o.applicationLinkId ?? null, this.cipher.encrypt(o.employer, `career.offer.employer:${o.userId}:${o.id}`), this.cipher.encrypt(o.role, `career.offer.role:${o.userId}:${o.id}`),
        o.amount ?? null, o.currency ?? null, o.period ?? null, o.billableDaysPerYear ?? null, o.hoursPerDay ?? null, o.employmentType ?? null, o.startDate ?? null, o.expiresAt ?? null,
        o.status, o.notes ? this.cipher.encrypt(o.notes, `career.offer.notes:${o.userId}:${o.id}`) : null, o.valuesStated, o.createdAt, o.updatedAt,
      ],
    );
  }
  async deleteOffer(userId: string, id: string): Promise<void> {
    await this.db.query('DELETE FROM career_offers WHERE user_id = $1 AND id = $2', [userId, id]);
  }

  // ----- JH-08 employer watchlist -----
  private watchOf(r: Row): EmployerWatch {
    const userId = r.user_id as string;
    const id = r.id as string;
    return present<EmployerWatch>({
      id,
      userId,
      campaignId: r.campaign_id as string,
      employer: this.cipher.decrypt(r.employer_enc as string, `career.watch.employer:${userId}:${id}`),
      officialUrl: r.official_url as string | null,
      status: r.status as EmployerWatch['status'],
      notes: r.notes_enc ? this.cipher.decrypt(r.notes_enc as string, `career.watch.notes:${userId}:${id}`) : undefined,
      lastCheckedAt: r.last_checked_at ? iso(r.last_checked_at) : undefined,
      createdAt: iso(r.created_at),
      updatedAt: iso(r.updated_at),
    });
  }
  async listWatches(userId: string): Promise<EmployerWatch[]> {
    const { rows } = await this.db.query('SELECT * FROM employer_watchlist WHERE user_id = $1 ORDER BY created_at ASC', [userId]);
    return rows.map((r) => this.watchOf(r));
  }
  async getWatch(userId: string, id: string): Promise<EmployerWatch | undefined> {
    const { rows } = await this.db.query('SELECT * FROM employer_watchlist WHERE user_id = $1 AND id = $2 LIMIT 1', [userId, id]);
    return rows[0] ? this.watchOf(rows[0]) : undefined;
  }
  async saveWatch(w: EmployerWatch): Promise<void> {
    await this.db.query(
      `INSERT INTO employer_watchlist (id, user_id, campaign_id, employer_enc, official_url, status, notes_enc, last_checked_at, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (id) DO UPDATE SET employer_enc=EXCLUDED.employer_enc, official_url=EXCLUDED.official_url, status=EXCLUDED.status, notes_enc=EXCLUDED.notes_enc, last_checked_at=EXCLUDED.last_checked_at, updated_at=EXCLUDED.updated_at`,
      [w.id, w.userId, w.campaignId, this.cipher.encrypt(w.employer, `career.watch.employer:${w.userId}:${w.id}`), w.officialUrl ?? null, w.status, w.notes ? this.cipher.encrypt(w.notes, `career.watch.notes:${w.userId}:${w.id}`) : null, w.lastCheckedAt ?? null, w.createdAt, w.updatedAt],
    );
  }
  async deleteWatch(userId: string, id: string): Promise<void> {
    await this.db.query('DELETE FROM employer_watchlist WHERE user_id = $1 AND id = $2', [userId, id]);
  }
  private signalOf(r: Row): EmployerSignal {
    const userId = r.user_id as string;
    const id = r.id as string;
    return present<EmployerSignal>({
      id,
      userId,
      watchId: r.watch_id as string,
      summary: this.cipher.decrypt(r.summary_enc as string, `career.signal:${userId}:${id}`),
      sourceRef: r.source_ref as string | null,
      observedAt: iso(r.observed_at),
      confidence: r.confidence as EmployerSignal['confidence'],
      createdAt: iso(r.created_at),
    });
  }
  async listSignals(userId: string, watchId: string): Promise<EmployerSignal[]> {
    const { rows } = await this.db.query('SELECT * FROM employer_signals WHERE user_id = $1 AND watch_id = $2 ORDER BY observed_at ASC', [userId, watchId]);
    return rows.map((r) => this.signalOf(r));
  }
  async saveSignal(s: EmployerSignal): Promise<void> {
    await this.db.query(
      `INSERT INTO employer_signals (id, user_id, watch_id, summary_enc, source_ref, observed_at, confidence, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (id) DO UPDATE SET summary_enc=EXCLUDED.summary_enc, source_ref=EXCLUDED.source_ref, observed_at=EXCLUDED.observed_at, confidence=EXCLUDED.confidence`,
      [s.id, s.userId, s.watchId, this.cipher.encrypt(s.summary, `career.signal:${s.userId}:${s.id}`), s.sourceRef ?? null, s.observedAt, s.confidence, s.createdAt],
    );
  }

  private outcomeFeedbackOf(r: Row): OutcomeFeedbackRecord {
    const userId = r.user_id as string;
    const id = r.id as string;
    return present<OutcomeFeedbackRecord>({
      id,
      userId,
      linkId: r.application_link_id as string,
      disposition: r.disposition as OutcomeFeedbackRecord['disposition'],
      provenance: r.provenance as OutcomeFeedbackRecord['provenance'],
      feedbackText: r.feedback_text_enc ? this.cipher.decrypt(r.feedback_text_enc as string, `career.outcome:${userId}:${id}`) : null,
      stage: r.stage_enc ? this.cipher.decrypt(r.stage_enc as string, `career.outcome.stage:${userId}:${id}`) : null,
      occurredAt: iso(r.occurred_at),
      createdAt: iso(r.created_at),
    });
  }
  async listOutcomeFeedback(userId: string): Promise<OutcomeFeedbackRecord[]> {
    const { rows } = await this.db.query('SELECT * FROM career_outcome_feedback WHERE user_id = $1 ORDER BY occurred_at DESC', [userId]);
    return rows.map((r) => this.outcomeFeedbackOf(r));
  }
  async saveOutcomeFeedback(o: OutcomeFeedbackRecord): Promise<void> {
    await this.db.query(
      `INSERT INTO career_outcome_feedback (id, user_id, application_link_id, disposition, provenance, feedback_text_enc, stage_enc, occurred_at, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (id) DO UPDATE SET disposition=EXCLUDED.disposition, provenance=EXCLUDED.provenance, feedback_text_enc=EXCLUDED.feedback_text_enc, stage_enc=EXCLUDED.stage_enc, occurred_at=EXCLUDED.occurred_at`,
      [
        o.id,
        o.userId,
        o.linkId,
        o.disposition,
        o.provenance,
        o.feedbackText ? this.cipher.encrypt(o.feedbackText, `career.outcome:${o.userId}:${o.id}`) : null,
        o.stage ? this.cipher.encrypt(o.stage, `career.outcome.stage:${o.userId}:${o.id}`) : null,
        o.occurredAt,
        o.createdAt,
      ],
    );
  }

  async deleteCareerDataForUser(userId: string): Promise<void> {
    // Child-to-parent order; the users FK also cascades, but explicit deletion keeps parity with InMemory.
    await this.db.query('DELETE FROM career_outcome_feedback WHERE user_id = $1', [userId]);
    await this.db.query('DELETE FROM employer_signals WHERE user_id = $1', [userId]);
    await this.db.query('DELETE FROM employer_watchlist WHERE user_id = $1', [userId]);
    await this.db.query('DELETE FROM career_offers WHERE user_id = $1', [userId]);
    await this.db.query('DELETE FROM career_tasks WHERE user_id = $1', [userId]);
    await this.db.query('DELETE FROM career_contacts WHERE user_id = $1', [userId]);
    await this.db.query('DELETE FROM campaign_milestones WHERE user_id = $1', [userId]);
    await this.db.query('DELETE FROM campaign_application_links WHERE user_id = $1', [userId]);
    await this.db.query('DELETE FROM opportunity_records WHERE user_id = $1', [userId]);
    await this.db.query('DELETE FROM evidence_claims WHERE user_id = $1', [userId]);
    await this.db.query('DELETE FROM career_cv_revisions WHERE user_id = $1', [userId]);
    await this.db.query('DELETE FROM career_campaigns WHERE user_id = $1', [userId]);
  }

  // ----- platform administrators (separate realm; the MFA secret is encrypted at rest) --

  private adminOf(r: Row): Admin {
    return {
      id: r.id as string,
      email: r.email as string,
      passwordHash: r.password_hash as string,
      createdAt: iso(r.created_at),
      mfaEnabled: Boolean(r.mfa_enabled),
      ...(r.mfa_secret ? { mfaSecret: this.cipher.decrypt(r.mfa_secret as string, `admin.mfa:${r.id as string}`) } : {}),
    };
  }

  async createAdmin(admin: Admin): Promise<void> {
    try {
      await this.db.query(
        `INSERT INTO admins (id, email, password_hash, created_at, mfa_secret, mfa_enabled)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [admin.id, admin.email, admin.passwordHash, admin.createdAt, admin.mfaSecret ? this.cipher.encrypt(admin.mfaSecret, `admin.mfa:${admin.id}`) : null, admin.mfaEnabled],
      );
    } catch (err) {
      const e = err as { code?: string; constraint?: string };
      if (e.code === '23505' && e.constraint === 'admins_email_key') throw new EmailTakenError();
      if (e.code === '23505') throw new Error(`Admin ${admin.id} already exists`);
      throw err;
    }
  }

  async getAdminById(id: string): Promise<Admin | undefined> {
    const { rows } = await this.db.query('SELECT * FROM admins WHERE id = $1', [id]);
    return rows[0] ? this.adminOf(rows[0]) : undefined;
  }

  async getAdminByEmail(email: string): Promise<Admin | undefined> {
    const { rows } = await this.db.query('SELECT * FROM admins WHERE email = $1', [email]);
    return rows[0] ? this.adminOf(rows[0]) : undefined;
  }

  async setAdminMfa(adminId: string, mfaSecret: string, mfaEnabled: boolean): Promise<void> {
    await this.db.query('UPDATE admins SET mfa_secret = $2, mfa_enabled = $3 WHERE id = $1', [adminId, mfaSecret ? this.cipher.encrypt(mfaSecret, `admin.mfa:${adminId}`) : null, mfaEnabled]);
  }

  async countAdmins(): Promise<number> {
    const { rows } = await this.db.query('SELECT COUNT(*)::int AS n FROM admins');
    return Number(rows[0]?.n ?? 0);
  }

  // ----- employer accounts ----------------------------------------------------------

  private employerOf(r: Record<string, unknown>): Employer {
    return {
      id: r.id as string,
      email: r.email as string,
      passwordHash: r.password_hash as string,
      companyName: r.company_name as string,
      createdAt: iso(r.created_at),
      emailVerified: Boolean(r.email_verified),
    };
  }

  async createEmployer(employer: Employer): Promise<void> {
    try {
      await this.db.query(
        `INSERT INTO employers (id, email, password_hash, company_name, created_at, email_verified)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [employer.id, employer.email, employer.passwordHash, employer.companyName, employer.createdAt, employer.emailVerified],
      );
    } catch (err) {
      const e = err as { code?: string; constraint?: string };
      if (e.code === '23505' && e.constraint === 'employers_email_key') throw new EmailTakenError();
      if (e.code === '23505') throw new Error(`Employer ${employer.id} already exists`);
      throw err;
    }
  }

  async getEmployerById(id: string): Promise<Employer | undefined> {
    const { rows } = await this.db.query('SELECT * FROM employers WHERE id = $1', [id]);
    return rows[0] ? this.employerOf(rows[0]) : undefined;
  }

  async getEmployerByEmail(email: string): Promise<Employer | undefined> {
    const { rows } = await this.db.query('SELECT * FROM employers WHERE email = $1', [email]);
    return rows[0] ? this.employerOf(rows[0]) : undefined;
  }

  async setEmployerEmailVerified(employerId: string, verified: boolean): Promise<void> {
    await this.db.query('UPDATE employers SET email_verified = $2 WHERE id = $1', [employerId, verified]);
  }

  async appendEmployerPostEntry(entry: EmployerPostEntry): Promise<void> {
    await this.db.query(
      'INSERT INTO employer_post_entries (id, employer_id, kind, posts, reference, at) VALUES ($1, $2, $3, $4, $5, $6)',
      [entry.id, entry.employerId, entry.kind, entry.posts, entry.reference, entry.at],
    );
  }

  async listEmployerPostEntries(employerId: string, limit?: number): Promise<EmployerPostEntry[]> {
    const { rows } = await this.db.query(
      `SELECT id, employer_id, kind, posts, reference, at FROM employer_post_entries WHERE employer_id = $1 ORDER BY at DESC, id DESC${limit === undefined ? '' : ' LIMIT $2'}`,
      limit === undefined ? [employerId] : [employerId, limit],
    );
    return rows.map((r) => ({
      id: r.id as string,
      employerId: r.employer_id as string,
      kind: r.kind as EmployerPostEntry['kind'],
      posts: Number(r.posts),
      reference: r.reference as string,
      at: iso(r.at),
    }));
  }

  async employerPostBalance(employerId: string): Promise<number> {
    const { rows } = await this.db.query('SELECT COALESCE(SUM(posts), 0)::bigint AS s FROM employer_post_entries WHERE employer_id = $1', [employerId]);
    return Number(rows[0]?.s ?? 0);
  }

  async findEmployerPostEntryByReference(employerId: string, reference: string): Promise<EmployerPostEntry | null> {
    const { rows } = await this.db.query(
      'SELECT id, employer_id, kind, posts, reference, at FROM employer_post_entries WHERE employer_id = $1 AND reference = $2 ORDER BY at ASC, id ASC LIMIT 1',
      [employerId, reference],
    );
    const r = rows[0];
    if (!r) return null;
    return { id: r.id as string, employerId: r.employer_id as string, kind: r.kind as EmployerPostEntry['kind'], posts: Number(r.posts), reference: r.reference as string, at: iso(r.at) };
  }

  async saveEmployerJobPost(post: EmployerJobPost): Promise<void> {
    await this.db.query(
      `INSERT INTO employer_job_posts (id, employer_id, job_id, posted_at, expires_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO UPDATE SET employer_id = EXCLUDED.employer_id, job_id = EXCLUDED.job_id, posted_at = EXCLUDED.posted_at, expires_at = EXCLUDED.expires_at`,
      [post.id, post.employerId, post.jobId, post.postedAt, post.expiresAt],
    );
  }

  async listEmployerJobPosts(employerId: string): Promise<EmployerJobPost[]> {
    const { rows } = await this.db.query(
      'SELECT id, employer_id, job_id, posted_at, expires_at FROM employer_job_posts WHERE employer_id = $1 ORDER BY posted_at DESC, id DESC',
      [employerId],
    );
    return rows.map((r) => ({
      id: r.id as string,
      employerId: r.employer_id as string,
      jobId: r.job_id as string,
      postedAt: iso(r.posted_at),
      expiresAt: iso(r.expires_at),
    }));
  }

  // ----- platform -------------------------------------------------------------------

  async getPlatformSetting<T>(key: string): Promise<T | undefined> {
    const { rows } = await this.db.query('SELECT value FROM platform_settings WHERE key = $1', [key]);
    return rows[0] ? (rows[0].value as T) : undefined;
  }

  async setPlatformSetting(key: string, value: unknown): Promise<void> {
    await this.db.query(
      'INSERT INTO platform_settings (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()',
      [key, json(value)],
    );
  }

  async claimOnce(key: string, at: string): Promise<boolean> {
    const res = await this.db.query('INSERT INTO platform_claims (key, claimed_at) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', [key, at]);
    return (res.rowCount ?? 0) > 0;
  }

  async purgeBefore(cutoff: string): Promise<Record<string, number>> {
    const count = async (sql: string) => (await this.db.query(sql, [cutoff])).rowCount ?? 0;
    return {
      applications: await count('DELETE FROM applications WHERE created_at < $1'),
      events: await count('DELETE FROM events WHERE occurred_at < $1'),
      notifications: await count('DELETE FROM notifications WHERE created_at < $1'),
      deliveries: await count('DELETE FROM notification_deliveries WHERE at < $1'),
      tokens: await count('DELETE FROM auth_tokens WHERE expires_at < $1'),
    };
  }

  async hitRateLimit(key: string, windowStart: string): Promise<number> {
    const { rows } = await this.db.query(
      `INSERT INTO rate_limit_windows (key, window_start, hits) VALUES ($1, $2, 1)
       ON CONFLICT (key, window_start) DO UPDATE SET hits = rate_limit_windows.hits + 1 RETURNING hits`,
      [key, windowStart],
    );
    return rows[0]?.hits as number;
  }

  // ----- notifications --------------------------------------------------------------

  async saveNotification(n: Notification): Promise<void> {
    await this.db.query(
      'INSERT INTO notifications (id, user_id, event_key, category, severity, subject, body, created_at, read_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
      [n.id, n.userId, n.eventKey, n.category, n.severity, n.subject, n.body, n.createdAt, n.readAt ?? null],
    );
  }

  async listNotifications(userId: string, limit = 200): Promise<Notification[]> {
    const { rows } = await this.db.query('SELECT * FROM notifications WHERE user_id = $1 ORDER BY seq DESC LIMIT $2', [userId, limit]);
    return rows.map((r) =>
      present<Notification>({
        id: r.id as string,
        userId: r.user_id as string,
        eventKey: r.event_key as string,
        category: r.category as string,
        severity: r.severity as Notification['severity'],
        subject: r.subject as string,
        body: r.body as string,
        createdAt: iso(r.created_at),
        readAt: r.read_at ? iso(r.read_at) : null,
      }),
    );
  }

  async markNotificationsRead(userId: string, ids: string[] | undefined, at: string): Promise<number> {
    const res = ids
      ? await this.db.query('UPDATE notifications SET read_at = $3 WHERE user_id = $1 AND read_at IS NULL AND id = ANY($2)', [userId, ids, at])
      : await this.db.query('UPDATE notifications SET read_at = $2 WHERE user_id = $1 AND read_at IS NULL', [userId, at]);
    return res.rowCount ?? 0;
  }

  async appendDelivery(d: NotificationDelivery): Promise<void> {
    await this.db.query('INSERT INTO notification_deliveries (id, user_id, event_key, channel, status, provider, at) VALUES ($1, $2, $3, $4, $5, $6, $7)', [
      d.id, d.userId, d.eventKey, d.channel, d.status, d.provider, d.at,
    ]);
  }

  async listDeliveries(userId: string, limit = 200): Promise<NotificationDelivery[]> {
    const { rows } = await this.db.query('SELECT * FROM notification_deliveries WHERE user_id = $1 ORDER BY seq DESC LIMIT $2', [userId, limit]);
    return rows.map((r) => ({
      id: r.id as string,
      userId: r.user_id as string,
      eventKey: r.event_key as string,
      channel: r.channel as NotificationDelivery['channel'],
      status: r.status as NotificationDelivery['status'],
      provider: r.provider as string,
      at: iso(r.at),
    }));
  }

  async getNotificationPreferences(userId: string): Promise<NotificationPreferences | undefined> {
    const { rows } = await this.db.query('SELECT data FROM notification_preferences WHERE user_id = $1', [userId]);
    return rows[0] ? (rows[0].data as NotificationPreferences) : undefined;
  }

  async saveNotificationPreferences(userId: string, preferences: NotificationPreferences): Promise<void> {
    await this.db.query(
      'INSERT INTO notification_preferences (user_id, data, updated_at) VALUES ($1, $2, now()) ON CONFLICT (user_id) DO UPDATE SET data = excluded.data, updated_at = now()',
      [userId, json(preferences)],
    );
  }
}

/** UsageMeter over the usage_records table. */
export class PostgresUsageMeter implements UsageMeter {
  constructor(private readonly db: Queryable) {}

  async record(entry: UsageRecord): Promise<void> {
    await this.db.query('INSERT INTO usage_records (user_id, purpose, input_tokens, output_tokens, acu, at) VALUES ($1, $2, $3, $4, $5, $6)', [
      entry.userId, entry.purpose, entry.inputTokens, entry.outputTokens, entry.acu, entry.at,
    ]);
  }

  async list(userId: string): Promise<UsageRecord[]> {
    const { rows } = await this.db.query('SELECT * FROM usage_records WHERE user_id = $1 ORDER BY id', [userId]);
    return rows.map((r) => ({
      userId: r.user_id as string,
      purpose: r.purpose as string,
      inputTokens: r.input_tokens as number,
      outputTokens: r.output_tokens as number,
      acu: r.acu as number,
      at: iso(r.at),
    }));
  }

  async totals(userId: string): Promise<UsageTotals> {
    const mine = await this.list(userId);
    const sum = (f: (r: UsageRecord) => number) => mine.reduce((a, r) => a + f(r), 0);
    return { calls: mine.length, inputTokens: sum((r) => r.inputTokens), outputTokens: sum((r) => r.outputTokens), acu: Math.round(sum((r) => r.acu) * 1000) / 1000 };
  }

  async deleteForUser(userId: string): Promise<void> {
    await this.db.query('DELETE FROM usage_records WHERE user_id = $1', [userId]);
  }

  async acuSince(userId: string | null, since: string): Promise<number> {
    const { rows } = userId === null
      ? await this.db.query('SELECT COALESCE(SUM(acu), 0)::float AS s FROM usage_records WHERE at >= $1', [since])
      : await this.db.query('SELECT COALESCE(SUM(acu), 0)::float AS s FROM usage_records WHERE user_id = $1 AND at >= $2', [userId, since]);
    return Math.round(Number(rows[0]?.s ?? 0) * 1000) / 1000;
  }
}
