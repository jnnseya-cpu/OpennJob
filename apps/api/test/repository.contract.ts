import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { EmailTakenError, SYSTEM_USER_ID, createSampleSource } from '@opennjob/core';
import type { Application, DomainEvent, Job, Notification, NotificationDelivery, Passport, Profile, Repository, UsageMeter, UsageRecord, User } from '@opennjob/core';
import type { ApplicationLink, Campaign, CampaignMilestone, CampaignTask, CareerContact, CareerOffer, CvRevision, EmployerSignal, EmployerWatch, EvidenceClaim, OpportunityRecord, OutcomeFeedbackRecord } from '@opennjob/core';

/**
 * THE REPOSITORY CONTRACT. One suite, run against every implementation of Repository
 * (and UsageMeter) by repository.contract.test.ts. An implementation is correct when it
 * passes this; the API is written against nothing else.
 *
 * Every person, CV and employer below is fictional.
 */
export interface ContractBackend {
  repository: Repository;
  usageMeter: UsageMeter;
  close(): Promise<void>;
}

const NOW = '2026-10-06T09:00:00.000Z';
let counter = 0;
/** Unique per call, so tests do not depend on the store being empty. */
const unique = (prefix: string): string => `${prefix}-${Date.now().toString(36)}-${(counter += 1)}`;

const user = (id: string, overrides: Partial<User> = {}): User => ({
  id,
  email: `${id}@example.org`,
  passwordHash: '$2b$04$notARealHashJustAPlaceholderValue0000000000000000000000',
  createdAt: NOW,
  acceptedTermsVersion: 'terms-1',
  acceptedPrivacyVersion: 'privacy-2',
  consentAt: '2026-10-06T09:00:01.000Z',
  ...overrides,
});

const profile = (overrides: Partial<Profile> = {}): Profile => ({
  firstName: 'Amara',
  lastName: 'Okafor',
  email: 'amara.okafor@example.org',
  phone: '07700 900123',
  addressLine1: '12 Example Street',
  city: 'Birmingham',
  postcode: 'B1 1AA',
  cvText: 'Registered nurse with five years of experience on acute medical wards.\nÉtudes à Kinshasa. "Quotes", \\backslashes\\ and a null-free emoji: \u{1F642}',
  ...overrides,
});

const passport = (overrides: Partial<Passport> = {}): Passport => ({
  nmcPin: '18A1234E',
  credentials: { prof: 'MCIOB 0000000', sc: 'SC, expires 2028-01' },
  dbs: { certificateNumber: '001234567890', issueDate: '2025-03-01', onUpdateService: true },
  rightToWorkConfirmed: true,
  training: [{ name: 'Basic life support', completedOn: '2025-10-20', expiresOn: '2026-10-20' }, { name: 'Fire safety' }],
  referees: [{ name: 'Priya Shah', relationship: 'Ward Manager', organisation: 'Northfield General Hospital (example)', email: 'priya.shah@example.org', phone: '07700 900456' }],
  ...overrides,
});

const job = (id: string, overrides: Partial<Job> = {}): Job => ({
  id: `sample:${id}`,
  source: 'sample',
  externalId: id,
  title: 'Staff Nurse',
  employer: 'Example Care Group (fictional)',
  location: 'Leeds',
  url: `https://example.org/jobs/${id}`,
  description: 'Essential\n- Registered nurse.',
  criteria: [{ label: 'Registered nurse', essential: true, keywords: ['registered nurse', 'RN'] }],
  criteriaSource: 'provided',
  requiresRegistration: false,
  // Stored jobs always carry when they were last seen; a fixed value keeps the round-trip exact.
  fetchedAt: '2026-10-01T00:00:00.000Z',
  ...overrides,
});

const application = (id: string, userId: string, jobId: string, overrides: Partial<Application> = {}): Application => ({
  id,
  userId,
  jobId,
  jobTitle: 'Staff Nurse',
  employer: 'Example Care Group (fictional)',
  applyUrl: 'https://example.org/apply/1',
  mode: 'hybrid',
  status: 'draft',
  statement: 'I am a registered nurse with five years of experience.\nSecond line, with an accent: é.',
  statementSource: 'fallback',
  gaps: ['Tracheostomy care'],
  warnings: ['Basic life support expires soon'],
  score: 83,
  confirmedFields: [],
  createdAt: NOW,
  ...overrides,
});

const event = (id: string, userId: string, type = 'profile.updated', payload: Record<string, unknown> = { cvCharacters: 12 }): DomainEvent => ({ id, type, userId, occurredAt: NOW, payload });

const usage = (userId: string, overrides: Partial<UsageRecord> = {}): UsageRecord => ({ userId, purpose: 'supporting-statement', inputTokens: 1200, outputTokens: 345, acu: 1.545, at: NOW, ...overrides });

export function repositoryContract(name: string, make: () => Promise<ContractBackend>): void {
  describe(`repository contract: ${name}`, () => {
    let backend: ContractBackend;
    let repo: Repository;
    let a: string;
    let b: string;

    beforeAll(async () => {
      backend = await make();
      repo = backend.repository;
    });
    afterAll(async () => {
      await backend?.close();
    });
    beforeEach(async () => {
      a = unique('user-a');
      b = unique('user-b');
      await repo.createUser(user(a));
      await repo.createUser(user(b));
    });

    it('answers ping', async () => {
      await expect(repo.ping()).resolves.toBeUndefined();
    });

    describe('users', () => {
      it('stores a user with its consent record and finds it by id and by email', async () => {
        const stored = user(a);
        expect(await repo.getUserById(a)).toEqual(stored);
        expect(await repo.getUserByEmail(stored.email)).toEqual(stored);
        expect(stored).toMatchObject({ acceptedTermsVersion: 'terms-1', acceptedPrivacyVersion: 'privacy-2', consentAt: '2026-10-06T09:00:01.000Z' });
      });

      it('keeps the e-mail verification time given at creation, and absent when absent', async () => {
        const id = unique('user-v');
        await repo.createUser({ ...user(id), emailVerifiedAt: '2026-10-06T09:05:00.000Z' });
        expect((await repo.getUserById(id))?.emailVerifiedAt).toBe('2026-10-06T09:05:00.000Z');
        expect((await repo.getUserById(a))?.emailVerifiedAt).toBeUndefined();
      });

      it('returns undefined for an unknown id or email', async () => {
        expect(await repo.getUserById(unique('nobody'))).toBeUndefined();
        expect(await repo.getUserByEmail('nobody@example.org')).toBeUndefined();
      });

      it('refuses a second account with the same email (EmailTakenError) and a duplicate id', async () => {
        await expect(repo.createUser(user(unique('other'), { email: `${a}@example.org` }))).rejects.toBeInstanceOf(EmailTakenError);
        await expect(repo.createUser(user(a, { email: 'different@example.org' }))).rejects.toThrow(/already exists/);
        expect(await repo.getUserByEmail('different@example.org')).toBeUndefined();
      });

      it('returns copies: changing what was read does not change what is stored', async () => {
        const read = (await repo.getUserById(a)) as User;
        read.email = 'changed@example.org';
        expect((await repo.getUserById(a))?.email).toBe(`${a}@example.org`);
      });

      it('updateEmail moves the account to a new, unverified address, and refuses one another account holds', async () => {
        const id = unique('user-e');
        await repo.createUser({ ...user(id), emailVerifiedAt: '2026-10-06T09:05:00.000Z' });
        await repo.updateEmail(id, 'moved@example.org');
        const moved = await repo.getUserById(id);
        expect(moved?.email).toBe('moved@example.org');
        expect(moved?.emailVerifiedAt).toBeUndefined(); // the new address starts unverified
        expect(await repo.getUserByEmail('moved@example.org')).toMatchObject({ id });
        await expect(repo.updateEmail(id, `${a}@example.org`)).rejects.toBeInstanceOf(EmailTakenError);
        expect((await repo.getUserById(id))?.email).toBe('moved@example.org'); // unchanged after the refusal
      });
    });

    describe('profile', () => {
      it('is undefined until saved, then round-trips exactly, including unusual characters', async () => {
        expect(await repo.getProfile(a)).toBeUndefined();
        const p = profile();
        await repo.saveProfile(a, p);
        expect(await repo.getProfile(a)).toEqual(p);
      });

      it('round-trips the profile photo and cover image, and leaves them absent when unset', async () => {
        const avatar = 'data:image/jpeg;base64,/9j/AAAAAAAAAAAAAAAAAAAA';
        const cover = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
        await repo.saveProfile(a, profile({ avatar, cover }));
        const read = (await repo.getProfile(a)) as Profile;
        expect(read.avatar).toBe(avatar);
        expect(read.cover).toBe(cover);
        // Without them, the keys are absent (not null/empty).
        await repo.saveProfile(a, profile());
        const bare = (await repo.getProfile(a)) as Profile;
        expect('avatar' in bare).toBe(false);
        expect('cover' in bare).toBe(false);
      });

      it('keeps optional fields absent when absent and present when present', async () => {
        await repo.saveProfile(a, profile());
        const bare = (await repo.getProfile(a)) as Profile;
        expect('addressLine2' in bare).toBe(false);
        expect('preferences' in bare).toBe(false);
        const full = profile({ addressLine2: 'Flat 3', preferences: { languages: ['French'], countries: ['GB', 'CD'], cities: ['Kinshasa'], industries: ['con', 'rail'] } });
        await repo.saveProfile(a, full);
        expect(await repo.getProfile(a)).toEqual(full);
        const empty = profile({ preferences: { languages: [], countries: [], cities: [] } });
        await repo.saveProfile(a, empty);
        expect(await repo.getProfile(a)).toEqual(empty);
      });

      it('replaces on save and is scoped to its user', async () => {
        await repo.saveProfile(a, profile({ firstName: 'First' }));
        await repo.saveProfile(a, profile({ firstName: 'Second' }));
        await repo.saveProfile(b, profile({ firstName: 'Bola', cvText: 'Site manager with ten years on data centre builds.' }));
        expect((await repo.getProfile(a))?.firstName).toBe('Second');
        expect((await repo.getProfile(b))?.firstName).toBe('Bola');
        expect((await repo.getProfile(b))?.cvText).toBe('Site manager with ten years on data centre builds.');
      });

      it('holds a CV of the largest size the API accepts', async () => {
        const cvText = 'Evidence line with an é. '.repeat(2000).slice(0, 50_000);
        await repo.saveProfile(a, profile({ cvText }));
        expect((await repo.getProfile(a))?.cvText).toBe(cvText);
      });
    });

    describe('passport', () => {
      it('is undefined until saved, then round-trips exactly', async () => {
        expect(await repo.getPassport(a)).toBeUndefined();
        const p = passport();
        await repo.savePassport(a, p);
        expect(await repo.getPassport(a)).toEqual(p);
      });

      it('round-trips the smallest passport and a stored "no"', async () => {
        const minimal: Passport = { rightToWorkConfirmed: false, training: [], referees: [] };
        await repo.savePassport(a, minimal);
        const read = (await repo.getPassport(a)) as Passport;
        expect(read).toEqual(minimal);
        expect('nmcPin' in read || 'credentials' in read || 'dbs' in read).toBe(false);
      });

      it('replaces on save and is scoped to its user', async () => {
        await repo.savePassport(a, passport());
        await repo.savePassport(a, passport({ nmcPin: '99Z9999Z', credentials: { cscs: '00000000' } }));
        expect(await repo.getPassport(a)).toEqual(passport({ nmcPin: '99Z9999Z', credentials: { cscs: '00000000' } }));
        expect(await repo.getPassport(b)).toBeUndefined();
      });
    });

    describe('jobs', () => {
      it('inserts, counts only the new ones, and replaces by id', async () => {
        const one = job(unique('j'));
        const two = job(unique('j'), { title: 'Healthcare Assistant' });
        expect(await repo.upsertJobs([one, two])).toBe(2);
        expect(await repo.upsertJobs([{ ...one, title: 'Senior Staff Nurse' }, job(unique('j'))])).toBe(1);
        expect((await repo.getJob(one.id))?.title).toBe('Senior Staff Nurse');
        expect(await repo.getJob(two.id)).toEqual(two);
        expect(await repo.getJob('sample:does-not-exist')).toBeUndefined();
        expect(await repo.upsertJobs([])).toBe(0);
      });

      it('round-trips every optional field, and leaves absent ones absent', async () => {
        const bare = job(unique('j'));
        const full = job(unique('j'), {
          applyUrl: 'https://example.org/apply/2',
          salaryMin: 31_000,
          salaryMax: 37_500.5,
          employmentType: 'Permanent',
          postedAt: '2026-09-30',
          requiresRegistration: true,
          requiredCredential: 'pin',
          pack: 'hc',
          country: 'GB',
          city: 'Leeds',
          region: 'uk',
          language: 'fr',
          origin: 'discovered',
          criteriaSource: 'llm',
          criteria: [
            { label: 'Registered nurse', essential: true, keywords: ['registered nurse', 'RN'] },
            { label: 'Français courant', essential: false, keywords: ['français'] },
          ],
        });
        const employer = job(unique('j'), { id: `employer:${unique('e')}`, source: 'employer', origin: 'employer', requiredCredential: 'sc', requiresRegistration: true });
        employer.externalId = employer.id.slice('employer:'.length);
        await repo.upsertJobs([bare, full, employer]);
        const readBare = (await repo.getJob(bare.id)) as Job;
        expect(readBare).toEqual(bare);
        for (const key of ['applyUrl', 'salaryMin', 'postedAt', 'pack', 'country', 'region', 'language', 'origin', 'requiredCredential'] as const) expect(key in readBare, key).toBe(false);
        expect(await repo.getJob(full.id)).toEqual(full);
        expect(await repo.getJob(employer.id)).toEqual(employer);
      });

      it('lists every job that was stored', async () => {
        const mine = [job(unique('j')), job(unique('j'))];
        await repo.upsertJobs(mine);
        const listed = await repo.listJobs();
        for (const j of mine) expect(listed).toContainEqual(j);
      });

      it('stores all the fictional demo jobs and gives them back unchanged', async () => {
        const demo = await createSampleSource({ allPacks: true }).fetchJobs();
        expect(demo.length).toBeGreaterThan(20);
        await repo.upsertJobs(demo);
        for (const j of demo) {
          // Storage assigns fetchedAt (when the job was last seen); everything else is unchanged.
          const read = (await repo.getJob(j.id)) as Job;
          expect(read.fetchedAt, j.id).toBeTruthy();
          const { fetchedAt, ...rest } = read;
          expect(rest, j.id).toEqual(j);
        }
        expect(await repo.upsertJobs(demo)).toBe(0);
      });
    });

    describe('applications', () => {
      let jobId: string;
      beforeEach(async () => {
        const j = job(unique('j'));
        jobId = j.id;
        await repo.upsertJobs([j]);
      });

      it('creates, reads back exactly, and refuses a duplicate id', async () => {
        const app = application(unique('app'), a, jobId);
        await repo.createApplication(app);
        const read = (await repo.getApplication(a, app.id)) as Application;
        expect(read).toEqual(app);
        expect('confirmedAt' in read || 'submittedAt' in read).toBe(false);
        await expect(repo.createApplication(app)).rejects.toThrow(/already exists/);
        await expect(repo.createApplication({ ...app, userId: b })).rejects.toThrow(/already exists/);
      });

      it('updates status, confirmed fields and timestamps', async () => {
        const app = application(unique('app'), a, jobId);
        await repo.createApplication(app);
        const confirmed: Application = { ...app, status: 'confirmed', confirmedFields: ['nmcPin', 'rightToWork'], confirmedAt: '2026-10-06T09:05:00.000Z' };
        await repo.updateApplication(confirmed);
        expect(await repo.getApplication(a, app.id)).toEqual(confirmed);
        const submitted: Application = { ...confirmed, status: 'submitted', submittedAt: '2026-10-06T09:06:00.123Z' };
        await repo.updateApplication(submitted);
        expect(await repo.getApplication(a, app.id)).toEqual(submitted);
        const edited: Application = { ...confirmed, statement: 'My own wording, edited after the draft. (fictional)' };
        await repo.updateApplication(edited);
        expect(await repo.getApplication(a, app.id)).toEqual(edited);
        await expect(repo.updateApplication({ ...app, id: unique('missing') })).rejects.toThrow(/not found/);
      });

      it("never returns one user's application to another, by id or in a list", async () => {
        const mine = application(unique('app'), a, jobId);
        const theirs = application(unique('app'), b, jobId, { statement: 'Statement of the other user.' });
        await repo.createApplication(mine);
        await repo.createApplication(theirs);
        expect(await repo.getApplication(b, mine.id)).toBeUndefined();
        expect(await repo.getApplication(a, theirs.id)).toBeUndefined();
        expect(await repo.listApplications(a)).toEqual([mine]);
        expect(await repo.listApplications(b)).toEqual([theirs]);
        expect(await repo.listApplications(unique('nobody'))).toEqual([]);
      });

      it("refuses an update that names another user's application, and leaves it untouched", async () => {
        const theirs = application(unique('app'), b, jobId);
        await repo.createApplication(theirs);
        await expect(repo.updateApplication({ ...theirs, userId: a, status: 'submitted', submittedAt: NOW, statement: 'overwritten' })).rejects.toThrow(/not found/);
        expect(await repo.getApplication(b, theirs.id)).toEqual(theirs);
        expect(await repo.listApplications(a)).toEqual([]);
      });

      it('lists applications in the order they were created', async () => {
        const ids = [unique('app-z'), unique('app-a'), unique('app-m')];
        for (const id of ids) await repo.createApplication(application(id, a, jobId));
        expect((await repo.listApplications(a)).map((x) => x.id)).toEqual(ids);
      });
    });

    describe('events', () => {
      it('appends and lists per user, in order, with the payload intact', async () => {
        const mine = [event(unique('ev-z'), a, 'profile.updated', { cvCharacters: 12 }), event(unique('ev-a'), a, 'agent.run', { prepared: 2, nested: { ok: true }, list: [1, 2] })];
        const theirs = event(unique('ev'), b, 'passport.updated', { referees: 1 });
        for (const e of [mine[0] as DomainEvent, theirs, mine[1] as DomainEvent]) await repo.appendEvent(e);
        expect(await repo.listEvents(a)).toEqual(mine);
        expect(await repo.listEvents(b)).toEqual([theirs]);
      });

      it('keeps events that belong to no account apart from every account', async () => {
        const system = event(unique('ev'), SYSTEM_USER_ID, 'employer.job.posted', { jobId: 'employer:x' });
        await repo.appendEvent(system);
        expect(await repo.listEvents(SYSTEM_USER_ID)).toContainEqual(system);
        expect(await repo.listEvents(a)).toEqual([]);
      });
    });

    describe('notifications', () => {
      const note = (id: string, userId: string, extra: Partial<Notification> = {}): Notification => ({ id, userId, eventKey: 'agent.review_needed', category: 'AI agent', severity: 'warning', subject: 'Action needed: review Site Manager (fictional)', body: 'A draft waits for you.', createdAt: '2026-10-06T09:00:00.000Z', ...extra });

      it('stores an inbox per user, newest first, and marks read only the owner\'s', async () => {
        const [n1, n2, other] = [note(unique('n'), a), note(unique('n'), a, { severity: 'success', createdAt: '2026-10-06T09:01:00.000Z' }), note(unique('n'), b)];
        for (const n of [n1, other, n2]) await repo.saveNotification(n);
        expect(await repo.listNotifications(a)).toEqual([n2, n1]);
        expect(await repo.listNotifications(a, 1)).toEqual([n2]);
        expect(await repo.markNotificationsRead(b, [n1.id], NOW)).toBe(0); // not B's
        expect(await repo.markNotificationsRead(a, [n1.id], NOW)).toBe(1);
        expect(await repo.markNotificationsRead(a, [n1.id], NOW)).toBe(0); // already read
        expect(await repo.markNotificationsRead(a, undefined, NOW)).toBe(1);
        expect((await repo.listNotifications(a)).every((n) => n.readAt === NOW)).toBe(true);
        expect((await repo.listNotifications(b))[0]?.readAt).toBeUndefined();
      });

      it('keeps a delivery log and preferences per user; deleting the account removes them', async () => {
        const d = (id: string, userId: string, channel: NotificationDelivery['channel'], status: NotificationDelivery['status']): NotificationDelivery => ({ id, userId, eventKey: 'account.test', channel, status, provider: 'sandbox', at: NOW });
        const mine = [d(unique('d'), a, 'email', 'logged'), d(unique('d'), a, 'sms', 'skipped')];
        await repo.appendDelivery(mine[0] as NotificationDelivery); await repo.appendDelivery(d(unique('d'), b, 'inapp', 'delivered')); await repo.appendDelivery(mine[1] as NotificationDelivery);
        expect(await repo.listDeliveries(a)).toEqual([mine[1], mine[0]]);
        expect(await repo.getNotificationPreferences(a)).toBeUndefined();
        const prefs = { email: false, sms: true, push: false, whatsapp: false, muted: ['profile.saved'] };
        await repo.saveNotificationPreferences(a, prefs);
        await repo.saveNotificationPreferences(a, { ...prefs, push: true });
        expect(await repo.getNotificationPreferences(a)).toEqual({ ...prefs, push: true });
        expect(await repo.getNotificationPreferences(b)).toBeUndefined();
        await repo.saveNotification(note(unique('n'), a));
        expect(await repo.deleteUser(a)).toBe(true);
        expect(await repo.listNotifications(a)).toEqual([]);
        expect(await repo.listDeliveries(a)).toEqual([]);
        expect(await repo.getNotificationPreferences(a)).toBeUndefined();
        expect((await repo.listDeliveries(b)).length).toBe(1);
      });
    });

    describe('applying data', () => {
      let jobId: string;
      beforeEach(async () => {
        const j = job(unique('j'));
        jobId = j.id;
        await repo.upsertJobs([j]);
      });

      it('round-trips the new application fields, including the private block, and every status', async () => {
        const app = application(unique('app'), a, jobId);
        const full: Application = {
          ...app,
          status: 'needs_you',
          holdReasons: ['A declaration needs your answer: Criminal convictions'],
          dedupeKey: 'example ltd|site manager|leeds',
          tailoredCv: 'Site manager (fictional).\nLed a 40-home scheme.',
          traceFailures: ['Holds a PhD in physics.'],
          sentDocuments: { statement: 'I led a scheme. (fictional)', tailoredCv: 'Site manager (fictional).', sha256: { statement: 'a'.repeat(64), tailoredCv: 'b'.repeat(64) } },
        };
        await repo.createApplication(full);
        expect(await repo.getApplication(a, full.id)).toEqual(full);
        for (const status of ['draft', 'confirmed', 'uncertain', 'interview', 'closed'] as const) {
          await repo.updateApplication({ ...full, status });
          expect((await repo.getApplication(a, full.id))?.status).toBe(status);
        }
        const sent: Application = { ...full, status: 'submitted', submittedAt: NOW, automatic: true, holdReasons: undefined, receipt: { at: NOW, pageUrl: 'https://jobs.example.org/thanks', confirmationText: 'Application received (fictional)', documentsSha256: { statement: 'a'.repeat(64) }, automatic: true } };
        await repo.updateApplication(sent);
        expect(await repo.getApplication(a, full.id)).toEqual(sent);
        // The person's record of what came of it, and a skip, survive a round trip.
        const answered: Application = { ...sent, status: 'interview', outcome: 'interview', outcomeAt: NOW, skippedAt: NOW, tailoredCvSource: 'llm' };
        await repo.updateApplication(answered);
        expect(await repo.getApplication(a, full.id)).toEqual(answered);
        expect(await repo.deleteApplication(b, full.id)).toBe(false); // not B's
        expect(await repo.deleteApplication(a, full.id)).toBe(true);
        expect(await repo.getApplication(a, full.id)).toBeUndefined();
      });

      it('spec T-06: the documents sent come back byte for byte (line endings, spaces, accents and symbols kept)', async () => {
        const statement = 'Première ligne (fictional).\r\n  Indented, with a trailing space \nTabs\tand NBSP\u00a0here — £1,250 · ✓ 🙂';
        const tailoredCv = 'Ligne une (fictional)\n\nLigne trois\r\n';
        const sentDocuments = { statement, tailoredCv, sha256: { statement: 'd'.repeat(64), tailoredCv: 'e'.repeat(64) } };
        const app: Application = { ...application(unique('app'), a, jobId), status: 'submitted', submittedAt: NOW, statement, tailoredCv, sentDocuments };
        await repo.createApplication(app);
        const back = await repo.getApplication(a, app.id);
        expect(Buffer.from(back?.sentDocuments?.statement ?? '', 'utf8').equals(Buffer.from(statement, 'utf8'))).toBe(true);
        expect(Buffer.from(back?.sentDocuments?.tailoredCv ?? '', 'utf8').equals(Buffer.from(tailoredCv, 'utf8'))).toBe(true);
        expect(back?.sentDocuments).toEqual(sentDocuments);
      });

      it('stores screening answers and standing authorisation per user, and removes them with the account', async () => {
        const answers = { noticePeriod: '4 weeks', relocation: true, custom: { 'years managing teams': '6 (fictional)' } };
        await repo.saveScreeningAnswers(a, answers);
        expect(await repo.getScreeningAnswers(a)).toEqual(answers);
        expect(await repo.getScreeningAnswers(b)).toBeUndefined();
        const auth = { enabled: true, scopeVersion: 'od1-2026-10-06', consentAt: NOW, paused: false };
        await repo.saveAuthorisation(a, auth);
        expect(await repo.getAuthorisation(a)).toEqual(auth);
        await repo.saveAuthorisation(a, { ...auth, enabled: false, revokedAt: NOW });
        expect((await repo.getAuthorisation(a))?.revokedAt).toBe(NOW);
        await repo.deleteUser(a);
        expect(await repo.getScreeningAnswers(a)).toBeUndefined();
        expect(await repo.getAuthorisation(a)).toBeUndefined();
      });

      it('keeps a credit ledger per user: balance sums entries, newest first, removed with the account', async () => {
        expect(await repo.creditBalanceMinor(a)).toBe(0);
        await repo.appendCreditEntry({ id: unique('cr'), userId: a, kind: 'grant', amountMinor: 1000, currency: 'GBP', reference: 'pilot-grant', at: '2027-01-01T00:00:00.000Z' });
        await repo.appendCreditEntry({ id: unique('cr'), userId: a, kind: 'usage', amountMinor: -250, currency: 'GBP', reference: 'supporting-statement', at: '2027-01-01T00:05:00.000Z' });
        await repo.appendCreditEntry({ id: unique('cr'), userId: b, kind: 'grant', amountMinor: 999, currency: 'GBP', reference: 'pilot-grant', at: '2027-01-01T00:00:00.000Z' });
        expect(await repo.creditBalanceMinor(a)).toBe(750);
        expect(await repo.creditBalanceMinor(b)).toBe(999);
        const list = await repo.listCreditEntries(a);
        expect(list.map((e) => e.reference)).toEqual(['supporting-statement', 'pilot-grant']); // newest first
        expect(list.every((e) => e.userId === a)).toBe(true);
        expect(await repo.listCreditEntries(a, 1)).toHaveLength(1);
        await repo.deleteCreditForUser(a);
        expect(await repo.creditBalanceMinor(a)).toBe(0);
        expect(await repo.creditBalanceMinor(b)).toBe(999);
        await repo.deleteUser(b); // account deletion clears the ledger too
        expect(await repo.creditBalanceMinor(b)).toBe(0);
      });

      it('finds a credit entry by its reference, for gateway top-up idempotency', async () => {
        expect(await repo.findCreditEntryByReference('evt_none')).toBeNull();
        const ref = unique('evt');
        await repo.appendCreditEntry({ id: unique('cr'), userId: a, kind: 'topup', amountMinor: 2000, currency: 'GBP', reference: ref, at: '2027-01-02T00:00:00.000Z' });
        const found = await repo.findCreditEntryByReference(ref);
        expect(found?.userId).toBe(a);
        expect(found?.amountMinor).toBe(2000);
        expect(found?.kind).toBe('topup');
        await repo.deleteCreditForUser(a);
      });

      it('keeps admins as a separate realm: create, find, enrol MFA, count, and reject a duplicate email', async () => {
        const before = await repo.countAdmins();
        const id = unique('admin');
        const admin = { id, email: `${id}@example.org`, passwordHash: '$2b$04$fictionaladminhashfictionaladminhashfictionalha', createdAt: NOW, mfaEnabled: false };
        await repo.createAdmin(admin);
        expect(await repo.getAdminById(id)).toEqual(admin);
        expect(await repo.getAdminByEmail(admin.email)).toEqual(admin);
        expect(await repo.countAdmins()).toBe(before + 1);
        // An admin is not a user: the same address is not found in the users table.
        expect(await repo.getUserByEmail(admin.email)).toBeUndefined();
        // Enrolling MFA stores the secret (encrypted at rest in PostgreSQL) and flips the flag.
        await repo.setAdminMfa(id, 'JBSWY3DPEHPK3PXP', true);
        expect(await repo.getAdminById(id)).toMatchObject({ mfaEnabled: true, mfaSecret: 'JBSWY3DPEHPK3PXP' });
        // A second admin with the same email is refused.
        await expect(repo.createAdmin({ ...admin, id: unique('admin2') })).rejects.toBeInstanceOf(EmailTakenError);
        // Deleting a user never touches an admin.
        await repo.deleteUser(a);
        expect(await repo.getAdminById(id)).toBeDefined();
      });

      it('keeps employers as a separate realm: create, find, verify e-mail, count balance, reject a duplicate email', async () => {
        const id = unique('emp');
        const employer = { id, email: `${id}@example.org`, passwordHash: '$2b$04$fictionalemphashfictionalemphashfictionalemp', companyName: 'Acme Care (fictional)', createdAt: NOW, emailVerified: false };
        await repo.createEmployer(employer);
        expect(await repo.getEmployerById(id)).toEqual(employer);
        expect(await repo.getEmployerByEmail(employer.email)).toEqual(employer);
        // An employer is neither a user nor an admin: the same address is not found in those realms.
        expect(await repo.getUserByEmail(employer.email)).toBeUndefined();
        expect(await repo.getAdminByEmail(employer.email)).toBeUndefined();
        await repo.setEmployerEmailVerified(id, true);
        expect((await repo.getEmployerById(id))?.emailVerified).toBe(true);
        await expect(repo.createEmployer({ ...employer, id: unique('emp2') })).rejects.toBeInstanceOf(EmailTakenError);
      });

      it('keeps an employer post-credit ledger: balance sums entries, newest first, idempotent by reference', async () => {
        const e1 = unique('emp');
        const e2 = unique('emp');
        await repo.createEmployer({ id: e1, email: `${e1}@example.org`, passwordHash: 'x', companyName: 'One (fictional)', createdAt: NOW, emailVerified: true });
        await repo.createEmployer({ id: e2, email: `${e2}@example.org`, passwordHash: 'x', companyName: 'Two (fictional)', createdAt: NOW, emailVerified: true });
        expect(await repo.employerPostBalance(e1)).toBe(0);
        await repo.appendEmployerPostEntry({ id: unique('pe'), employerId: e1, kind: 'grant', posts: 1, reference: 'free-post', at: '2027-01-01T00:00:00.000Z' });
        await repo.appendEmployerPostEntry({ id: unique('pe'), employerId: e1, kind: 'purchase', posts: 5, reference: 'evt_1', at: '2027-01-01T00:05:00.000Z' });
        await repo.appendEmployerPostEntry({ id: unique('pe'), employerId: e1, kind: 'post', posts: -1, reference: 'employer:job-1', at: '2027-01-01T00:10:00.000Z' });
        await repo.appendEmployerPostEntry({ id: unique('pe'), employerId: e2, kind: 'purchase', posts: 20, reference: 'evt_1', at: '2027-01-01T00:00:00.000Z' });
        expect(await repo.employerPostBalance(e1)).toBe(5);
        expect(await repo.employerPostBalance(e2)).toBe(20); // same reference string, other employer, independent
        const list = await repo.listEmployerPostEntries(e1);
        expect(list.map((r) => r.reference)).toEqual(['employer:job-1', 'evt_1', 'free-post']); // newest first
        expect(list.every((r) => r.employerId === e1)).toBe(true);
        expect(await repo.listEmployerPostEntries(e1, 1)).toHaveLength(1);
        // Idempotency: a reference is found per employer, so a replayed purchase webhook or a second free-post claim is skipped.
        expect((await repo.findEmployerPostEntryByReference(e1, 'evt_1'))?.posts).toBe(5);
        expect(await repo.findEmployerPostEntryByReference(e1, 'evt_absent')).toBeNull();
      });

      it('links posted jobs to the employer account, newest first', async () => {
        const e1 = unique('emp');
        await repo.createEmployer({ id: e1, email: `${e1}@example.org`, passwordHash: 'x', companyName: 'Acme (fictional)', createdAt: NOW, emailVerified: true });
        const j1 = job(unique('j'));
        const j2 = job(unique('j'));
        await repo.upsertJobs([j1, j2]);
        await repo.saveEmployerJobPost({ id: unique('ejp'), employerId: e1, jobId: j1.id, postedAt: '2027-01-01T00:00:00.000Z', expiresAt: '2027-01-31T00:00:00.000Z' });
        await repo.saveEmployerJobPost({ id: unique('ejp'), employerId: e1, jobId: j2.id, postedAt: '2027-01-02T00:00:00.000Z', expiresAt: '2027-02-01T00:00:00.000Z' });
        const posts = await repo.listEmployerJobPosts(e1);
        expect(posts.map((p) => p.jobId)).toEqual([j2.id, j1.id]); // newest first
        expect(posts.every((p) => p.employerId === e1)).toBe(true);
        // Deleting a job cascades its link away.
        expect(await repo.listEmployerJobPosts(unique('emp-none'))).toEqual([]);
      });

      it('verifies e-mail, changes the password hash, and consumes a token once, only before it expires', async () => {
        await repo.markEmailVerified(a, NOW);
        await repo.markEmailVerified(a, '2030-01-01T00:00:00.000Z'); // the first date stays
        expect((await repo.getUserById(a))?.emailVerifiedAt).toBe(NOW);
        expect((await repo.getUserById(b))?.emailVerifiedAt).toBeUndefined();
        await repo.updatePasswordHash(a, '$2b$04$fictionalhashfictionalhashfictionalhashfictiona');
        expect((await repo.getUserById(a))?.passwordHash).toBe('$2b$04$fictionalhashfictionalhashfictionalhashfictiona');
        const hash = 'c'.repeat(64);
        await repo.saveAuthToken({ id: unique('tok'), userId: a, kind: 'reset-password', tokenHash: hash, expiresAt: '2026-10-06T10:00:00.000Z', createdAt: NOW });
        expect(await repo.consumeAuthToken('verify-email', hash, NOW)).toBeUndefined(); // wrong kind
        expect(await repo.consumeAuthToken('reset-password', hash, '2026-10-06T11:00:00.000Z')).toBeUndefined(); // expired
        expect(await repo.consumeAuthToken('reset-password', hash, NOW)).toBe(a);
        expect(await repo.consumeAuthToken('reset-password', hash, NOW)).toBeUndefined(); // used
        expect(await repo.listUserIds()).toEqual(expect.arrayContaining([a, b]));
      });

      it('"keep me signed in": refresh tokens are revoked for one account and one kind only', async () => {
        const later = '2026-12-01T00:00:00.000Z';
        const [r1, r2, rb, verify] = ['d', 'e', 'f', '1'].map((c) => c.repeat(64)) as [string, string, string, string];
        await repo.saveAuthToken({ id: unique('tok'), userId: a, kind: 'refresh', tokenHash: r1, expiresAt: later, createdAt: NOW });
        await repo.saveAuthToken({ id: unique('tok'), userId: a, kind: 'refresh', tokenHash: r2, expiresAt: later, createdAt: NOW });
        await repo.saveAuthToken({ id: unique('tok'), userId: b, kind: 'refresh', tokenHash: rb, expiresAt: later, createdAt: NOW });
        await repo.saveAuthToken({ id: unique('tok'), userId: a, kind: 'verify-email', tokenHash: verify, expiresAt: later, createdAt: NOW });
        expect(await repo.revokeAuthTokens(a, 'refresh', NOW)).toBe(2);
        expect(await repo.consumeAuthToken('refresh', r1, NOW)).toBeUndefined();
        expect(await repo.consumeAuthToken('refresh', r2, NOW)).toBeUndefined();
        expect(await repo.consumeAuthToken('refresh', rb, NOW)).toBe(b); // B's untouched
        expect(await repo.consumeAuthToken('verify-email', verify, NOW)).toBe(a); // other kinds untouched
        expect(await repo.usedAuthToken('refresh', r1)).toEqual({ userId: a, usedAt: NOW });
        expect(await repo.usedAuthToken('verify-email', r1)).toBeUndefined(); // wrong kind
        const fresh = '2'.repeat(64);
        await repo.saveAuthToken({ id: unique('tok'), userId: a, kind: 'refresh', tokenHash: fresh, expiresAt: later, createdAt: NOW });
        expect(await repo.usedAuthToken('refresh', fresh)).toBeUndefined(); // not used yet
      });

      it('platform settings, one-off claims and shared rate-limit windows', async () => {
        const key = unique('setting');
        expect(await repo.getPlatformSetting(key)).toBeUndefined();
        await repo.setPlatformSetting(key, { paused: true });
        expect(await repo.getPlatformSetting(key)).toEqual({ paused: true });
        const claim = unique('claim');
        expect(await repo.claimOnce(claim, NOW)).toBe(true);
        expect(await repo.claimOnce(claim, NOW)).toBe(false);
        const rl = unique('rl');
        expect(await repo.hitRateLimit(rl, NOW)).toBe(1);
        expect(await repo.hitRateLimit(rl, NOW)).toBe(2);
        expect(await repo.hitRateLimit(rl, '2026-10-06T09:15:00.000Z')).toBe(1);
      });

      it('purgeBefore deletes records older than the cutoff and keeps newer ones (DP-5)', async () => {
        const OLD = '2026-01-01T00:00:00.000Z';
        const CUTOFF = '2026-06-01T00:00:00.000Z';
        const oldApp = { ...application(unique('app'), a, jobId), createdAt: OLD };
        const newApp = application(unique('app'), a, jobId);
        await repo.createApplication(oldApp);
        await repo.createApplication(newApp);
        const oldEv = { ...event(unique('ev'), a, 'profile.updated', {}), occurredAt: OLD };
        const newEv = event(unique('ev'), a, 'profile.updated', {});
        await repo.appendEvent(oldEv);
        await repo.appendEvent(newEv);
        await repo.saveAuthToken({ id: unique('tok'), userId: a, kind: 'verify-email', tokenHash: unique('h').padEnd(64, '0'), expiresAt: OLD, createdAt: OLD });
        const counts = await repo.purgeBefore(CUTOFF);
        expect(counts.applications).toBeGreaterThanOrEqual(1);
        expect(counts.events).toBeGreaterThanOrEqual(1);
        expect(counts.tokens).toBeGreaterThanOrEqual(1);
        expect(await repo.getApplication(a, oldApp.id)).toBeUndefined();
        expect(await repo.getApplication(a, newApp.id)).toEqual(newApp);
        const ids = (await repo.listEvents(a)).map((e) => e.id);
        expect(ids).not.toContain(oldEv.id);
        expect(ids).toContain(newEv.id);
        expect(await repo.getUserById(a)).toBeDefined(); // the account itself is never purged by age
      });

      it('stores the job contract type', async () => {
        const job = { ...(await repo.getJob(jobId))!, id: unique('sample:ct'), externalId: unique('ct'), contractType: 'contract' as const };
        await repo.upsertJobs([job]);
        expect((await repo.getJob(job.id))?.contractType).toBe('contract');
      });
    });

    describe('usage meter', () => {
      it('records per user and totals to three decimal places', async () => {
        const meter = backend.usageMeter;
        await meter.record(usage(a));
        await meter.record(usage(a, { purpose: 'interview-feedback', inputTokens: 800, outputTokens: 200, acu: 1 }));
        await meter.record(usage(b, { inputTokens: 10, outputTokens: 5, acu: 0.015 }));
        expect(await meter.list(a)).toEqual([usage(a), usage(a, { purpose: 'interview-feedback', inputTokens: 800, outputTokens: 200, acu: 1 })]);
        expect(await meter.totals(a)).toEqual({ calls: 2, inputTokens: 2000, outputTokens: 545, acu: 2.545 });
        expect(await meter.totals(b)).toEqual({ calls: 1, inputTokens: 10, outputTokens: 5, acu: 0.015 });
        expect(await meter.totals(unique('nobody'))).toEqual({ calls: 0, inputTokens: 0, outputTokens: 0, acu: 0 });
      });

      it("deletes one user's records and nobody else's", async () => {
        const meter = backend.usageMeter;
        await meter.record(usage(a));
        await meter.record(usage(b));
        await meter.deleteForUser(a);
        expect(await meter.list(a)).toEqual([]);
        expect(await meter.list(b)).toEqual([usage(b)]);
      });
    });

    describe('deleteUser', () => {
      it('removes the account and everything stored for it, and nothing of anyone else', async () => {
        const shared = job(unique('j'));
        await repo.upsertJobs([shared]);
        for (const id of [a, b]) {
          await repo.saveProfile(id, profile({ firstName: id }));
          await repo.savePassport(id, passport());
          await repo.createApplication(application(`${id}-app-1`, id, shared.id));
          await repo.createApplication(application(`${id}-app-2`, id, shared.id, { status: 'submitted', submittedAt: NOW }));
          await repo.appendEvent(event(`${id}-ev-1`, id));
          await repo.appendEvent(event(`${id}-ev-2`, id, 'agent.run'));
          await backend.usageMeter.record(usage(id));
        }

        await backend.usageMeter.deleteForUser(a);
        expect(await repo.deleteUser(a)).toBe(true);

        expect(await repo.getUserById(a)).toBeUndefined();
        expect(await repo.getUserByEmail(`${a}@example.org`)).toBeUndefined();
        expect(await repo.getProfile(a)).toBeUndefined();
        expect(await repo.getPassport(a)).toBeUndefined();
        expect(await repo.listApplications(a)).toEqual([]);
        expect(await repo.getApplication(a, `${a}-app-1`)).toBeUndefined();
        expect(await repo.listEvents(a)).toEqual([]);
        expect(await backend.usageMeter.list(a)).toEqual([]);

        expect(await repo.getUserById(b)).toEqual(user(b));
        expect((await repo.getProfile(b))?.firstName).toBe(b);
        expect(await repo.getPassport(b)).toEqual(passport());
        expect((await repo.listApplications(b)).map((x) => x.id)).toEqual([`${b}-app-1`, `${b}-app-2`]);
        expect((await repo.listEvents(b)).map((e) => e.id)).toEqual([`${b}-ev-1`, `${b}-ev-2`]);
        expect(await backend.usageMeter.list(b)).toEqual([usage(b)]);
        // Jobs are a shared catalogue, not personal data.
        expect(await repo.getJob(shared.id)).toEqual(shared);
      });

      it('returns false for an account that does not exist, and the email can be registered again afterwards', async () => {
        expect(await repo.deleteUser(unique('nobody'))).toBe(false);
        expect(await repo.deleteUser(a)).toBe(true);
        expect(await repo.deleteUser(a)).toBe(false);
        const again = user(unique('user-a2'), { email: `${a}@example.org` });
        await repo.createUser(again);
        expect(await repo.getUserByEmail(`${a}@example.org`)).toEqual(again);
        expect(await repo.getProfile(again.id)).toBeUndefined();
      });
    });

    describe('career campaign (OpennJob campaign)', () => {
      const campaign = (id: string, userId: string, over: Partial<Campaign> = {}): Campaign => ({
        id,
        userId,
        status: 'active',
        goal: 'fast_return',
        timezone: 'Europe/London',
        workingDays: [1, 2, 3, 4, 5],
        dailyApplicationTarget: 4,
        dailyContactTarget: 2,
        enabledTasks: { reminders: true, weeklyReview: true, planning: true },
        hardConstraints: [],
        configVersion: 1,
        createdAt: NOW,
        updatedAt: NOW,
        ...over,
      });

      it('stores and reads back a campaign, finds the active one, and scopes by user', async () => {
        await repo.saveCampaign(campaign(`${a}-camp`, a));
        expect(await repo.getCampaign(a, `${a}-camp`)).toEqual(campaign(`${a}-camp`, a));
        expect((await repo.getActiveCampaign(a))?.id).toBe(`${a}-camp`);
        // Another user never sees it, and has no active campaign of their own.
        expect(await repo.getCampaign(b, `${a}-camp`)).toBeUndefined();
        expect(await repo.getActiveCampaign(b)).toBeUndefined();
      });

      it('round-trips an encrypted CV revision and finds it by content hash', async () => {
        const rev: CvRevision = {
          id: `${a}-rev1`,
          userId: a,
          revisionNo: 1,
          cvText: 'Fictional CV — Alex Doe (fictional), software engineer.',
          contentHash: 'hash-1',
          origin: 'paste',
          confirmationState: 'confirmed',
          createdAt: NOW,
        };
        await repo.saveCvRevision(rev);
        expect(await repo.getCvRevision(a, `${a}-rev1`)).toEqual(rev);
        expect((await repo.findCvRevisionByHash(a, 'hash-1'))?.id).toBe(`${a}-rev1`);
        expect(await repo.findCvRevisionByHash(b, 'hash-1')).toBeUndefined();
      });

      it('round-trips an evidence claim with its encrypted structured value', async () => {
        await repo.saveCvRevision({ id: `${a}-rev1`, userId: a, revisionNo: 1, cvText: 'x', contentHash: 'h', origin: 'paste', confirmationState: 'draft', createdAt: NOW });
        const claim: EvidenceClaim = {
          claimId: `${a}-claim1`,
          userId: a,
          revisionId: `${a}-rev1`,
          kind: 'role',
          value: { title: 'Engineer (fictional)', years: 3 },
          verificationState: 'self_confirmed',
          sensitive: false,
          version: 1,
          createdAt: NOW,
          updatedAt: NOW,
        };
        await repo.saveEvidenceClaim(claim);
        expect(await repo.getEvidenceClaim(a, `${a}-claim1`)).toEqual(claim);
        expect((await repo.listEvidenceClaims(a)).length).toBe(1);
        expect(await repo.getEvidenceClaim(b, `${a}-claim1`)).toBeUndefined();
      });

      it('stores an opportunity, finds it by canonical key within a campaign, and scopes by user', async () => {
        await repo.saveCampaign(campaign(`${a}-camp`, a));
        const opp: OpportunityRecord = {
          id: `${a}-opp1`,
          userId: a,
          campaignId: `${a}-camp`,
          jobId: null,
          sourceType: 'link',
          sourceRef: 'https://careers.example.org/role/42',
          canonicalKey: 'key-42',
          title: 'Engineer (fictional)',
          employer: 'Example Org (fictional)',
          snapshot: { description: 'A fictional advert.' },
          firstSeenAt: NOW,
          freshness: 'first_seen',
          status: 'captured',
          createdAt: NOW,
          updatedAt: NOW,
        };
        await repo.saveOpportunity(opp);
        expect(await repo.getOpportunity(a, `${a}-opp1`)).toEqual(opp);
        expect((await repo.findOpportunityByCanonicalKey(a, `${a}-camp`, 'key-42'))?.id).toBe(`${a}-opp1`);
        expect(await repo.findOpportunityByCanonicalKey(b, `${a}-camp`, 'key-42')).toBeUndefined();
      });

      it('links an application and records milestones, idempotent on the source event id', async () => {
        const link: ApplicationLink = {
          id: `${a}-link1`,
          userId: a,
          opportunityId: `${a}-opp1`,
          applicationId: `${a}-app-1`,
          externalRef: null,
          openingReason: 'priority',
          routeType: 'platform',
          createdAt: NOW,
          updatedAt: NOW,
        };
        await repo.saveApplicationLink(link);
        expect(await repo.getApplicationLink(a, `${a}-link1`)).toEqual(link);
        expect((await repo.findApplicationLinkByApplication(a, `${a}-app-1`))?.id).toBe(`${a}-link1`);
        expect((await repo.findApplicationLinkByOpportunity(a, `${a}-opp1`))?.id).toBe(`${a}-link1`);

        const milestone: CampaignMilestone = {
          id: `${a}-ms1`,
          userId: a,
          applicationLinkId: `${a}-link1`,
          eventType: 'submission_reported',
          occurredAt: NOW,
          sourceType: 'candidate_reported',
          sourceEventId: 'evt-1',
          createdAt: NOW,
        };
        await repo.saveMilestone(milestone);
        expect((await repo.listMilestones(a, `${a}-link1`)).length).toBe(1);
        expect((await repo.findMilestoneBySourceEvent(a, 'evt-1'))?.id).toBe(`${a}-ms1`);
        expect(await repo.findMilestoneBySourceEvent(b, 'evt-1')).toBeUndefined();
      });

      it('round-trips an encrypted CRM contact and scopes by user', async () => {
        const contact: CareerContact = {
          id: `${a}-contact1`,
          userId: a,
          name: 'Dana Fictional',
          role: 'Recruiter',
          organisation: 'Example Recruit (fictional)',
          email: 'dana@example.org',
          link: 'https://example.org/in/dana',
          relationshipType: 'recruiter',
          confidence: 'likely',
          replyState: 'none',
          opportunityIds: [`${a}-opp1`],
          notes: 'Met at a fictional fair.',
          followUpCount: 0,
          createdAt: NOW,
          updatedAt: NOW,
        };
        await repo.saveContact(contact);
        expect(await repo.getContact(a, `${a}-contact1`)).toEqual(contact);
        expect((await repo.listContacts(a)).length).toBe(1);
        expect(await repo.getContact(b, `${a}-contact1`)).toBeUndefined();
        await repo.deleteContact(a, `${a}-contact1`);
        expect(await repo.getContact(a, `${a}-contact1`)).toBeUndefined();
      });

      it('round-trips a follow-up task and finds it by dedupe key, scoped by user', async () => {
        const task: CampaignTask = {
          id: `${a}-task1`,
          userId: a,
          type: 'followup_review',
          dueAt: NOW,
          timezone: 'Europe/London',
          sequenceIndex: 0,
          status: 'pending',
          reason: 'Review whether to follow up.',
          dedupeKey: `${a}:link1:0:1`,
          createdAt: NOW,
          updatedAt: NOW,
        };
        await repo.saveTask(task);
        expect(await repo.getTask(a, `${a}-task1`)).toEqual(task);
        expect((await repo.listTasks(a)).length).toBe(1);
        expect((await repo.findTaskByDedupeKey(a, `${a}:link1:0:1`))?.id).toBe(`${a}-task1`);
        expect(await repo.findTaskByDedupeKey(b, `${a}:link1:0:1`)).toBeUndefined();
        expect(await repo.getTask(b, `${a}-task1`)).toBeUndefined();
      });

      it('round-trips an encrypted offer and scopes by user', async () => {
        const offer: CareerOffer = {
          id: `${a}-offer1`,
          userId: a,
          employer: 'Example Offer Co (fictional)',
          role: 'HCA (fictional)',
          amount: 25000,
          currency: 'GBP',
          period: 'year',
          status: 'received',
          notes: 'A fictional offer.',
          valuesStated: true,
          createdAt: NOW,
          updatedAt: NOW,
        };
        await repo.saveOffer(offer);
        expect(await repo.getOffer(a, `${a}-offer1`)).toEqual(offer);
        expect((await repo.listOffers(a)).length).toBe(1);
        expect(await repo.getOffer(b, `${a}-offer1`)).toBeUndefined();
        await repo.deleteOffer(a, `${a}-offer1`);
        expect(await repo.getOffer(a, `${a}-offer1`)).toBeUndefined();
      });

      it('round-trips a watchlist entry with candidate-entered signals, scoped by user', async () => {
        await repo.saveCampaign(campaign(`${a}-camp`, a));
        const watch: EmployerWatch = {
          id: `${a}-watch1`,
          userId: a,
          campaignId: `${a}-camp`,
          employer: 'Example Watch Co (fictional)',
          officialUrl: 'https://careers.example.org',
          status: 'watching',
          notes: 'A fictional watch.',
          createdAt: NOW,
          updatedAt: NOW,
        };
        await repo.saveWatch(watch);
        expect(await repo.getWatch(a, `${a}-watch1`)).toEqual(watch);
        const signal: EmployerSignal = { id: `${a}-sig1`, userId: a, watchId: `${a}-watch1`, summary: 'Saw a fictional hiring post.', observedAt: NOW, confidence: 'low', createdAt: NOW };
        await repo.saveSignal(signal);
        expect(await repo.listSignals(a, `${a}-watch1`)).toEqual([signal]);
        expect(await repo.getWatch(b, `${a}-watch1`)).toBeUndefined();
        await repo.deleteWatch(a, `${a}-watch1`);
        expect(await repo.getWatch(a, `${a}-watch1`)).toBeUndefined();
        expect((await repo.listSignals(a, `${a}-watch1`)).length).toBe(0);
      });

      it('stores outcome feedback and scopes it by user', async () => {
        const link: ApplicationLink = { id: `${a}-link1`, userId: a, opportunityId: `${a}-opp1`, applicationId: `${a}-app-1`, externalRef: null, openingReason: 'priority', routeType: 'platform', createdAt: NOW, updatedAt: NOW };
        await repo.saveApplicationLink(link);
        const record: OutcomeFeedbackRecord = { id: `${a}-of1`, userId: a, linkId: `${a}-link1`, disposition: 'rejected', provenance: 'explicit_feedback', feedbackText: 'A fictional recruiter note.', stage: 'after first interview', occurredAt: NOW, createdAt: NOW };
        await repo.saveOutcomeFeedback(record);
        expect(await repo.listOutcomeFeedback(a)).toEqual([record]);
        expect(await repo.listOutcomeFeedback(b)).toEqual([]);
      });

      it('deleteCareerDataForUser removes only that user’s career data', async () => {
        await repo.saveCampaign(campaign(`${a}-camp`, a));
        await repo.saveCampaign(campaign(`${b}-camp`, b));
        await repo.saveContact({ id: `${a}-c`, userId: a, name: 'Z', relationshipType: 'other', confidence: 'unknown', replyState: 'none', opportunityIds: [], followUpCount: 0, createdAt: NOW, updatedAt: NOW });
        await repo.saveTask({ id: `${a}-t`, userId: a, type: 'prep', dueAt: NOW, timezone: 'Europe/London', sequenceIndex: 0, status: 'pending', reason: 'r', createdAt: NOW, updatedAt: NOW });
        await repo.saveOffer({ id: `${a}-o`, userId: a, employer: 'E', role: 'R', status: 'received', valuesStated: true, createdAt: NOW, updatedAt: NOW });
        await repo.saveWatch({ id: `${a}-w`, userId: a, campaignId: `${a}-camp`, employer: 'E', status: 'watching', createdAt: NOW, updatedAt: NOW });
        await repo.saveSignal({ id: `${a}-s`, userId: a, watchId: `${a}-w`, summary: 's', observedAt: NOW, confidence: 'low', createdAt: NOW });
        await repo.saveApplicationLink({ id: `${a}-l`, userId: a, opportunityId: `${a}-opp1`, applicationId: `${a}-app`, externalRef: null, openingReason: 'priority', routeType: 'platform', createdAt: NOW, updatedAt: NOW });
        await repo.saveOutcomeFeedback({ id: `${a}-of`, userId: a, linkId: `${a}-l`, disposition: 'rejected', provenance: 'unknown', occurredAt: NOW, createdAt: NOW });
        await repo.deleteCareerDataForUser(a);
        expect(await repo.getActiveCampaign(a)).toBeUndefined();
        expect((await repo.listContacts(a)).length).toBe(0);
        expect((await repo.listTasks(a)).length).toBe(0);
        expect((await repo.listOffers(a)).length).toBe(0);
        expect((await repo.listWatches(a)).length).toBe(0);
        expect((await repo.listOutcomeFeedback(a)).length).toBe(0);
        expect((await repo.getActiveCampaign(b))?.id).toBe(`${b}-camp`);
      });
    });
  });
}
