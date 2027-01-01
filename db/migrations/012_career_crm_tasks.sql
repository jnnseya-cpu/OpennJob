-- OpennJob - migration 012: OpennJob campaign CRM + follow-up tasks (additive; spec docs/OPENNJOB-CAMPAIGN-SPEC.md, JH-11/JH-12).
--
-- Two more private, per-user sidecar tables. career_contacts is the candidate's own relationship
-- workspace (recruiters, hiring managers, former colleagues, network). career_tasks is the
-- follow-up/daily-planner backlog driven by the EXISTING scheduler and repository claim logic - no
-- independent cron. Both reference users(id) ON DELETE CASCADE and are removed by
-- deleteCareerDataForUser in both repositories.
--
-- Personal data: contact name, email, link and notes are personal data and are ENCRYPTED by the API
-- (FieldCipher) before they reach these TEXT columns. Non-sensitive metadata (relationship type,
-- confidence, reply state, counters, dates) is stored in the clear so lists work without decrypting.
-- Never place a declaration here. Contacts are candidate-entered; no address book is imported.

CREATE TABLE IF NOT EXISTS career_contacts (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name_enc          TEXT NOT NULL,
  role              TEXT,
  organisation      TEXT,
  email_enc         TEXT,
  link_enc          TEXT,
  source            TEXT,
  -- recruiter | hiring_manager | former_colleague | client | supplier | alumni | other
  relationship_type TEXT NOT NULL,
  -- confirmed | likely | unknown
  confidence        TEXT NOT NULL,
  preferred_channel TEXT,
  last_interaction_at TIMESTAMPTZ,
  next_action_at    TIMESTAMPTZ,
  -- none | replied | opted_out | invalid | suppressed
  reply_state       TEXT NOT NULL DEFAULT 'none',
  opportunity_ids   JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes_enc         TEXT,
  follow_up_count   INTEGER NOT NULL DEFAULT 0,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS career_contacts_user_idx ON career_contacts (user_id, created_at);

CREATE TABLE IF NOT EXISTS career_tasks (
  id                  TEXT PRIMARY KEY,
  user_id             TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  opportunity_id      TEXT REFERENCES opportunity_records(id) ON DELETE CASCADE,
  application_link_id TEXT REFERENCES campaign_application_links(id) ON DELETE CASCADE,
  contact_id          TEXT REFERENCES career_contacts(id) ON DELETE CASCADE,
  -- followup_review | network | prep | interview | resolve_uncertain
  type                TEXT NOT NULL,
  due_at              TIMESTAMPTZ NOT NULL,
  timezone            TEXT NOT NULL DEFAULT 'Europe/London',
  sequence_index      INTEGER NOT NULL DEFAULT 0,
  -- pending | done | cancelled | snoozed
  status              TEXT NOT NULL DEFAULT 'pending',
  reason              TEXT NOT NULL DEFAULT '',
  dedupe_key          TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS career_tasks_user_due_idx ON career_tasks (user_id, due_at);
-- Idempotent follow-up generation: one task per userId:applicationLinkId:sequence:version.
CREATE UNIQUE INDEX IF NOT EXISTS career_tasks_dedupe_idx ON career_tasks (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
