/** Shared domain types. No framework imports anywhere in packages/core. */
import type { Region } from './geo';

export type Mode = 'review' | 'hybrid' | 'auto';
export const MODES: readonly Mode[] = ['review', 'hybrid', 'auto'];

export interface Criterion {
  label: string;
  /** Essential criteria carry weight 2, desirable carry weight 1. */
  essential: boolean;
  /** A criterion is met when any keyword appears in the CV. */
  keywords: string[];
}

export type JobSource = 'greenhouse' | 'lever' | 'ashby' | 'adzuna' | 'reed' | 'reliefweb' | 'jooble' | 'sample' | 'employer' | 'link' | 'workday' | 'successfactors';

/** Industry packs. See packs.ts. */
export type PackId = 'con' | 'dc' | 'en' | 'rail' | 'fr' | 'hc';
/** The language an application is written in. */
export type JobLanguage = 'en' | 'fr';
/** How the job reached OpennJob: found by the system from its sources, or posted by an employer (optional). */
export type JobOrigin = 'discovered' | 'employer';

export interface Job {
  /** `${source}:${externalId}` */
  id: string;
  source: JobSource;
  externalId: string;
  title: string;
  employer: string;
  location: string;
  url: string;
  applyUrl?: string;
  description: string;
  salaryMin?: number;
  salaryMax?: number;
  employmentType?: string;
  postedAt?: string;
  criteria: Criterion[];
  criteriaSource: 'llm' | 'fallback' | 'provided';
  /** Kept from v1. true means the same as requiredCredential: 'pin'. */
  requiresRegistration: boolean;
  /** Passport credential the applicant must hold to be eligible, e.g. 'pin' or 'sc'. */
  requiredCredential?: string;
  /** Industry pack. Absent when the job could not be classified. */
  pack?: PackId;
  /** ISO 3166-1 alpha-2, upper case. Absent when the source did not say and it could not be inferred. */
  country?: string;
  city?: string;
  /** Derived from country by regionOf() in geo.ts. */
  region?: Region;
  /** Absent means 'en'. */
  language?: JobLanguage;
  /** When discovery last saw this job (ISO). A job not re-seen for a while is treated as expired and dropped from matches. Absent counts as fresh. */
  fetchedAt?: string;
  /** Absent means 'discovered'. Matching treats both origins alike. */
  origin?: JobOrigin;
  /** Permanent or contract, when the source says or the advert makes it clear. Absent = not known. */
  contractType?: ContractType;
}

export type ContractType = 'permanent' | 'contract';
/** What the candidate is looking for. Nothing selected means all three. */
export type SearchType = 'uk-permanent' | 'uk-contract' | 'international';
export const SEARCH_TYPES: readonly SearchType[] = ['uk-permanent', 'uk-contract', 'international'];

/**
 * What the candidate asked to see. IF NOTHING IS SELECTED, EVERYTHING IS AVAILABLE:
 * every empty list means "no restriction". See inScope() in preferences.ts.
 */
export interface Preferences {
  /** Names from LANGUAGES, e.g. "French". Also evidence for a criterion asking for that language. */
  languages: string[];
  /** ISO 3166-1 alpha-2 codes. */
  countries: string[];
  /** City names; a city only narrows the country it belongs to. */
  cities: string[];
  /** UK permanent, UK contract, international. Empty or absent means all three. */
  searchTypes?: SearchType[];
  /** Job titles the person wants searched. When set, these are used instead of the titles read from the CV. */
  searchTitles?: string[];
  /** The person's own minimum match score (50-100). The agent uses the higher of this and the platform's threshold. */
  minScore?: number;
  /**
   * Companies to search for by name, on top of the CV's job titles (for example an employer and the
   * contractors it works with). Their jobs are still scored against the CV like any other.
   */
  targetEmployers?: string[];
  /**
   * The interview rate the person aims for (0-100). With enough recorded outcomes, the agent's
   * score bar for automatic applications rises until applications at or above it reach this.
   */
  targetInterviewRate?: number;
  /**
   * The person's industries, most relevant first (ids from the pack registry, e.g. ["con", "rail"]).
   * OpennJob tailors the experience to these — the credential passport, interview questions and the
   * default matches view — the way the pilot was tailored to one field. Absent or empty means
   * OpennJob auto-detects them from the CV (detectPacks) and shows all packs until it has a CV. The
   * person can change them on their Profile; this never decides which declarations a form asks (that
   * follows the job), and never answers one.
   */
  industries?: PackId[];
}

export interface Profile {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  postcode: string;
  /** Plain-text CV. */
  cvText: string;
  /** Absent means no preferences: everything is available. */
  preferences?: Preferences;
  /** The person's own profile photo, as a small data: URL (personal data; stored encrypted). Absent means none. */
  avatar?: string;
  /** The person's own cover/banner image, as a small data: URL (personal data; stored encrypted). Absent means none. */
  cover?: string;
}

export interface TrainingRecord {
  name: string;
  /** ISO date, YYYY-MM-DD */
  completedOn?: string;
  /** ISO date, YYYY-MM-DD. Omit when the training does not expire. */
  expiresOn?: string;
}

export interface Referee {
  name: string;
  relationship: string;
  organisation: string;
  email: string;
  phone: string;
}

export interface DbsDetails {
  certificateNumber?: string;
  /** ISO date, YYYY-MM-DD */
  issueDate?: string;
  onUpdateService?: boolean;
}

/** The "credential passport". Everything in here is treated as sensitive when filling forms. */
export interface Passport {
  /** v1 field, still accepted. Read it through credentialOf(passport, 'pin') / nmcPinOf(passport). */
  nmcPin?: string;
  /**
   * Credential id -> what the user typed, e.g. { prof: 'MCIOB 1234567', sc: 'SC, expires 2028-01' }.
   * Ids come from the pack registry (packs.ts). OpennJob stores these; it verifies none of them.
   */
  credentials?: Record<string, string>;
  dbs?: DbsDetails;
  /** The user's own confirmation that they have the right to work in the UK. Not a verification. */
  rightToWorkConfirmed: boolean;
  /**
   * Right to work and sponsorship per country, each resting on a document the person says they
   * hold (owner decision OD-5, work-rights.ts). Used to answer those two questions on forms for
   * jobs in that country without asking again. OpennJob does not see or check the document.
   */
  workRights?: WorkRightsRecord[];
  training: TrainingRecord[];
  referees: Referee[];
}

export interface WorkRightsRecord {
  /** ISO 3166-1 alpha-2, upper case. */
  country: string;
  /** "Do you have the right to work in <country>?" */
  rightToWork: boolean;
  /** "Will you now or in future need visa sponsorship to work in <country>?" */
  requiresSponsorship: boolean;
  /** The document the person holds as evidence, from WORK_RIGHTS_BASES. */
  basis: string;
  /** YYYY-MM-DD. After this date the record is not used. Absent for a document without expiry. */
  documentExpires?: string;
  /** ISO time the person confirmed this record. A record without it is never used. */
  confirmedAt: string;
}

export const EMPTY_PASSPORT: Passport = { rightToWorkConfirmed: false, training: [], referees: [] };

/**
 * draft      prepared by the agent, waiting for the person (or for the queue)
 * confirmed  approved by the person, not yet sent
 * needs_you  held: a declaration to answer, a question with no stored answer, a failed truth
 *            check, a CAPTCHA or login wall, the daily limit... (holdReasons says which)
 * submitted  sent, with a receipt
 * uncertain  submit was pressed but no confirmation was seen; never retried automatically
 * interview  the person recorded an interview invitation
 * closed     finished (rejected, withdrawn, filled)
 */
export type ApplicationStatus = 'draft' | 'confirmed' | 'needs_you' | 'submitted' | 'uncertain' | 'interview' | 'closed';
export type ApplicationOutcome = 'interview' | 'rejected' | 'no-reply';
export const APPLICATION_OUTCOMES: readonly ApplicationOutcome[] = ['interview', 'rejected', 'no-reply'];

export const APPLICATION_STATUSES: readonly ApplicationStatus[] = ['draft', 'confirmed', 'needs_you', 'submitted', 'uncertain', 'interview', 'closed'];

/** Proof that an application was sent (APP-7). Encrypted at rest. */
export interface ApplicationReceipt {
  at: string;
  pageUrl: string;
  /** The site's own confirmation text, as shown after submitting. */
  confirmationText: string;
  /** SHA-256 of each document sent, as computed where it was sent. */
  documentsSha256: Record<string, string>;
  /** true when sent by the agent under standing authorisation. */
  automatic: boolean;
}

/** The exact documents an application used (TAI-6). Encrypted at rest. */
export interface SentDocuments {
  statement: string;
  tailoredCv: string;
  sha256: { statement: string; tailoredCv: string };
}

/**
 * OD-6 (owner decision, 8 October 2026): declarations the person answers once, in their own words
 * of yes or no, and that the agent then answers for them on every form. Encrypted at rest with the
 * screening answers. Each is the person's own declaration, made in their name.
 */
export interface DeclarationAnswers {
  /** "Have you ever had a criminal conviction or caution (spent or unspent)?" */
  everConvicted?: boolean;
  /** "Do you have any conflict of interest with the employer?" */
  conflictOfInterest?: boolean;
  /** Tick "I certify the information I have given is true" and privacy / terms consent boxes. */
  certifyAndConsent?: boolean;
  /** Answer equality-monitoring questions "Prefer not to say". */
  equalityPreferNotToSay?: boolean;
}

/** Ordinary screening answers, stored once and reused (SCR-1). Never declarations (SCR-3). Encrypted at rest. */
export interface ScreeningAnswers {
  noticePeriod?: string;
  salaryExpectation?: string;
  dayRate?: string;
  relocation?: boolean;
  travel?: boolean;
  yearsExperience?: string;
  drivingLicence?: boolean;
  /** OD-6: the person's own answers to declarations, filled on every form (owner decision, 8 October 2026). */
  declarations?: DeclarationAnswers;
  /** Answers the person gave to other ordinary questions, keyed by the normalised question. */
  custom: Record<string, string>;
}

/** Standing authorisation (APP-2): explicit, dated, revocable. Scope per OD-1. */
export interface StandingAuthorisation {
  enabled: boolean;
  /** The wording the person agreed to (versioned), and when. */
  scopeVersion: string;
  consentAt?: string;
  revokedAt?: string;
  /** The person's pause (APP-10). */
  paused: boolean;
}

/** One in-app notification. Subject and body name at most a job title, an employer and counts. */
export interface Notification {
  id: string;
  userId: string;
  eventKey: string;
  category: string;
  severity: 'info' | 'success' | 'warning' | 'critical';
  subject: string;
  body: string;
  createdAt: string;
  readAt?: string;
}

/** One attempt to deliver one event on one channel. No content and no address are kept. */
export interface NotificationDelivery {
  id: string;
  userId: string;
  eventKey: string;
  channel: 'email' | 'inapp' | 'sms' | 'push' | 'whatsapp';
  /** delivered (in-app), sent (provider accepted), logged (sandbox: no provider), skipped (opted out), failed */
  status: 'delivered' | 'sent' | 'logged' | 'skipped' | 'failed';
  provider: string;
  at: string;
}

export interface Application {
  id: string;
  userId: string;
  jobId: string;
  jobTitle: string;
  employer: string;
  applyUrl: string;
  mode: Mode;
  status: ApplicationStatus;
  statement: string;
  statementSource: 'llm' | 'fallback';
  /** Essential criteria with no evidence in the CV. Shown to the user, never hidden. */
  gaps: string[];
  warnings: string[];
  score: number;
  /** Field ids / categories the user explicitly confirmed (audit trail). */
  confirmedFields: string[];
  createdAt: string;
  confirmedAt?: string;
  submittedAt?: string;
  /** Why the application is held for the person (status needs_you). */
  holdReasons?: string[];
  /** employer|title|location, normalised: the duplicate check (APP-6). */
  dedupeKey?: string;
  /** Sent by the agent under standing authorisation. */
  automatic?: boolean;
  /** When the queue was given the go to submit it (counts towards the daily limit). */
  attemptedAt?: string;
  /** What came of it, recorded by the person: measures replies per route (OpennJob does not read e-mail). */
  outcome?: ApplicationOutcome;
  outcomeAt?: string;
  /** The person skipped it in the daily review, so it never went out automatically. */
  skippedAt?: string;
  /** The tailored CV (TAI-2). Encrypted at rest. */
  tailoredCv?: string;
  /** 'llm': rewritten for the advert and traced to the CV at fact level; 'reorder': the CV's own lines, most relevant first. */
  tailoredCvSource?: 'llm' | 'reorder';
  /** Sentences of the tailored documents that could not be traced to the source (TAI-3). */
  traceFailures?: string[];
  sentDocuments?: SentDocuments;
  receipt?: ApplicationReceipt;
}

/**
 * An account. `passwordHash` is a one-way hash (bcrypt); it never leaves the API.
 * The consent fields record which versions of the terms and the privacy notice the
 * person accepted when they registered, and when.
 */
export interface User {
  id: string;
  /** Lower case, unique. */
  email: string;
  passwordHash: string;
  createdAt: string;
  acceptedTermsVersion: string;
  acceptedPrivacyVersion: string;
  /** When the two versions above were accepted. */
  consentAt: string;
  /** When the address was verified (ACC-2). Absent: not verified. */
  emailVerifiedAt?: string;
}

/**
 * A platform administrator. A SEPARATE identity realm from {@link User}: an admin is never a
 * user and a user is never an admin, and the two carry different access-token audiences. Admins
 * manage the whole platform (both OpennJob and, in future, JNN Workforce Solutions); an ordinary
 * person's account — the owner's included — carries no admin power. Admins are created by
 * invite/seed only, never by public registration, and MFA (TOTP) is required before a full admin
 * token is issued.
 */
export interface Admin {
  id: string;
  /** Lower case, unique among admins. Independent of the users table: the same address may be both. */
  email: string;
  passwordHash: string;
  createdAt: string;
  /** TOTP shared secret (base32). Absent until the admin enrols MFA; stored encrypted at rest. */
  mfaSecret?: string;
  /** True once MFA enrolment was confirmed with a valid code. No full admin token is issued until then. */
  mfaEnabled: boolean;
}

/**
 * An employer account. A SEPARATE identity realm from {@link User} and {@link Admin}: an employer is
 * never a candidate and never an admin, and carries its own access-token audience. Employers register
 * publicly, verify their e-mail, buy job-posting packages and post jobs to the OpennJob board within
 * the post credits they hold. An employer account holds no candidate personal data and no candidate's
 * token opens an employer route. This realm is gated by OPENNJOB_EMPLOYER_ACCOUNTS_ENABLED.
 */
export interface Employer {
  id: string;
  /** Lower case, unique among employers. Independent of the users and admins tables. */
  email: string;
  passwordHash: string;
  /** Company or organisation name, shown on the employer's job posts. */
  companyName: string;
  createdAt: string;
  /** True once the employer confirmed their e-mail. No job may be posted until then. */
  emailVerified: boolean;
}

/**
 * One line of an employer's job-posting credit ledger. The balance is the sum of `posts`. A credit is
 * one job post (a 30-day listing), not money. `reference` is a short code only — a package id, the
 * free-post grant reason, a gateway event id, or the id of the job a post was spent on — never
 * personal data.
 */
export type EmployerPostEntryKind = 'purchase' | 'grant' | 'post' | 'refund' | 'adjustment';

export interface EmployerPostEntry {
  id: string;
  employerId: string;
  kind: EmployerPostEntryKind;
  /** Signed count of post credits. Positive adds (`purchase`, `grant`, `refund`); negative spends (`post`). */
  posts: number;
  reference: string;
  at: string;
}

/**
 * Links a posted job to the employer account that posted it, with the 30-day listing window. Kept
 * apart from {@link Job} so discovery and the existing shared-key posting route are untouched.
 */
export interface EmployerJobPost {
  id: string;
  employerId: string;
  /** The id of the `source: 'employer'` job this post created. */
  jobId: string;
  postedAt: string;
  /** When the 30-day listing lapses (ISO). */
  expiresAt: string;
}

/** Events that belong to no account (an employer's posting, an account deletion) carry this user id. */
export const SYSTEM_USER_ID = 'system';

export interface DomainEvent {
  id: string;
  type: string;
  userId: string;
  occurredAt: string;
  /** Ids and counters only. Never put CV text or declaration answers in an event payload. */
  payload: Record<string, unknown>;
}

/** Injectable clock so time-dependent rules are testable. */
export type Clock = () => Date;
export const systemClock: Clock = () => new Date();
