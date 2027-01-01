-- OpennJob - migration 011: OpennJob campaign campaign foundation (additive; spec docs/OPENNJOB-CAMPAIGN-SPEC.md).
--
-- A private, per-user career-campaign sidecar on top of the existing domain. It never replaces
-- profiles, jobs, applications, the match score or the safety policy. Every table references
-- users(id) ON DELETE CASCADE, so account deletion removes all of it (matched by an explicit
-- deleteCareerDataForUser in both repositories).
--
-- Personal data: CV revision text, evidence-claim payloads/snippets, the private opportunity
-- snapshot (description/salary/notes) and milestone notes are personal data and are ENCRYPTED by
-- the API (FieldCipher) before they reach these TEXT columns. Non-sensitive display/dedup metadata
-- (status, canonical key, title, employer, dates) is stored in the clear so lists and deduplication
-- work without decrypting every row. Never put a declaration (convictions, clearance, health,
-- safeguarding, fitness to practise) here: those stay in the passport / own-answers.

CREATE TABLE IF NOT EXISTS career_campaigns (
  id                       TEXT PRIMARY KEY,
  user_id                  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- draft | active | paused | completed | archived
  status                   TEXT NOT NULL,
  -- fast_return | advancement | contract_interim | transition
  goal                     TEXT NOT NULL,
  timezone                 TEXT NOT NULL DEFAULT 'Europe/London',
  working_days             JSONB NOT NULL DEFAULT '[1,2,3,4,5]'::jsonb,
  daily_application_target INTEGER NOT NULL DEFAULT 4,
  daily_contact_target     INTEGER NOT NULL DEFAULT 2,
  enabled_tasks            JSONB NOT NULL DEFAULT '{"reminders":true,"weeklyReview":true,"planning":true}'::jsonb,
  hard_constraints         JSONB NOT NULL DEFAULT '[]'::jsonb,
  config_version           INTEGER NOT NULL DEFAULT 1,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS career_campaigns_user_idx ON career_campaigns (user_id, status, created_at DESC);
-- At most one active campaign per user (the default; archived/paused/draft are unbounded).
CREATE UNIQUE INDEX IF NOT EXISTS career_campaigns_one_active ON career_campaigns (user_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS career_cv_revisions (
  id                 TEXT PRIMARY KEY,
  user_id            TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  revision_no        INTEGER NOT NULL,
  -- Encrypted master-CV snapshot text. Profile.cv_text stays the master for the old flows.
  cv_text            TEXT NOT NULL,
  content_hash       TEXT NOT NULL,
  -- profile | paste | upload
  origin             TEXT NOT NULL,
  source_locator     TEXT,
  supersedes_id      TEXT,
  -- draft | confirmed
  confirmation_state TEXT NOT NULL DEFAULT 'draft',
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, revision_no)
);
CREATE INDEX IF NOT EXISTS career_cv_revisions_user_idx ON career_cv_revisions (user_id, revision_no DESC);
CREATE INDEX IF NOT EXISTS career_cv_revisions_hash_idx ON career_cv_revisions (user_id, content_hash);

CREATE TABLE IF NOT EXISTS evidence_claims (
  claim_id           TEXT PRIMARY KEY,
  user_id            TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  revision_id        TEXT NOT NULL,
  -- role | project | education | skill | language | achievement | positioning
  kind               TEXT NOT NULL,
  -- Encrypted JSON structured claim value.
  value              TEXT NOT NULL,
  -- Encrypted verbatim snippet or candidate note.
  evidence_snippet   TEXT,
  source_locator     TEXT,
  -- extracted_unreviewed | self_confirmed | document_supported | independently_verified | disputed | retired
  verification_state TEXT NOT NULL DEFAULT 'extracted_unreviewed',
  confidence         TEXT,
  confirmed_at       TIMESTAMPTZ,
  supersedes         TEXT,
  sensitive          BOOLEAN NOT NULL DEFAULT false,
  version            INTEGER NOT NULL DEFAULT 1,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS evidence_claims_user_idx ON evidence_claims (user_id, created_at ASC);
CREATE INDEX IF NOT EXISTS evidence_claims_revision_idx ON evidence_claims (user_id, revision_id);

CREATE TABLE IF NOT EXISTS opportunity_records (
  id               TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  campaign_id      TEXT NOT NULL,
  -- Canonical shared job id when safely resolved; NULL for a manual-only capture. Not a FK:
  -- a captured advert may reference a job that is not in the shared catalogue.
  job_id           TEXT,
  -- platform | link | paste | manual_lead | employer_board | alert
  source_type      TEXT NOT NULL,
  source_ref       TEXT,
  canonical_key    TEXT NOT NULL,
  title            TEXT NOT NULL,
  employer         TEXT NOT NULL,
  location         TEXT,
  agency           TEXT,
  -- Encrypted private snapshot JSON (description/salary text/notes/provenance).
  snapshot         TEXT NOT NULL,
  posted_at        TIMESTAMPTZ,
  closing_at       TIMESTAMPTZ,
  first_seen_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_verified_at TIMESTAMPTZ,
  -- verified_live | first_seen | stale_unverified | expired | closed | unavailable | source_blocked | signal_only
  freshness        TEXT NOT NULL,
  -- captured | qualified | review | blocked | signal_only | pursued | archived | expired | closed
  status           TEXT NOT NULL DEFAULT 'captured',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS opportunity_records_user_idx ON opportunity_records (user_id, status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS opportunity_records_canonical ON opportunity_records (user_id, campaign_id, canonical_key);

CREATE TABLE IF NOT EXISTS campaign_application_links (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  opportunity_id  TEXT NOT NULL,
  -- Canonical OpenNJob application id (platform route) OR a manual external reference; not both.
  application_id  TEXT,
  external_ref    TEXT,
  opening_reason  TEXT NOT NULL DEFAULT '',
  -- platform | manual
  route_type      TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS campaign_application_links_user_idx ON campaign_application_links (user_id, created_at ASC);
CREATE INDEX IF NOT EXISTS campaign_application_links_app_idx ON campaign_application_links (user_id, application_id);
CREATE UNIQUE INDEX IF NOT EXISTS campaign_application_links_opp ON campaign_application_links (user_id, opportunity_id);

CREATE TABLE IF NOT EXISTS campaign_milestones (
  id                  TEXT PRIMARY KEY,
  user_id             TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  application_link_id TEXT NOT NULL,
  event_type          TEXT NOT NULL,
  occurred_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- candidate_reported | canonical | system
  source_type         TEXT NOT NULL,
  source_event_id     TEXT,
  -- Encrypted optional free-text note.
  note                TEXT,
  supersedes_id       TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS campaign_milestones_user_idx ON campaign_milestones (user_id, application_link_id, occurred_at ASC);
-- A canonical event is projected to a milestone at most once per user (idempotent projection).
CREATE UNIQUE INDEX IF NOT EXISTS campaign_milestones_source_event ON campaign_milestones (user_id, source_event_id) WHERE source_event_id IS NOT NULL;
