-- OpennJob - migration 013: OpennJob campaign offers + employer watchlist (additive; spec JH-08/JH-15).
--
-- career_offers holds the candidate's recorded offers (JH-15). employer_watchlist + employer_signals
-- hold a candidate-entered watchlist (JH-08) — there is NO automated scraping: every signal is a
-- candidate's own observation, honouring the no-automation-without-a-terms-check rule. All reference
-- users(id) ON DELETE CASCADE and are removed by deleteCareerDataForUser in both repositories.
--
-- Personal data: offer employer/role/notes and watchlist notes/signal summaries are ENCRYPTED by the
-- API (FieldCipher) before reaching these TEXT columns. Non-sensitive metadata (status, currency,
-- period, dates, confidence) is stored in the clear so lists and deterministic comparison work.

CREATE TABLE IF NOT EXISTS career_offers (
  id                   TEXT PRIMARY KEY,
  user_id              TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  application_link_id  TEXT REFERENCES campaign_application_links(id) ON DELETE SET NULL,
  employer_enc         TEXT NOT NULL,
  role_enc             TEXT NOT NULL,
  amount               NUMERIC,
  currency             TEXT,
  -- year | day | hour
  period               TEXT,
  billable_days_per_year INTEGER,
  hours_per_day        NUMERIC,
  employment_type      TEXT,
  start_date           TIMESTAMPTZ,
  expires_at           TIMESTAMPTZ,
  -- received | accepted | declined | withdrawn | expired
  status               TEXT NOT NULL DEFAULT 'received',
  notes_enc            TEXT,
  values_stated        BOOLEAN NOT NULL DEFAULT true,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS career_offers_user_idx ON career_offers (user_id, created_at);

CREATE TABLE IF NOT EXISTS employer_watchlist (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  campaign_id     TEXT NOT NULL REFERENCES career_campaigns(id) ON DELETE CASCADE,
  employer_enc    TEXT NOT NULL,
  official_url    TEXT,
  -- watching | paused | archived
  status          TEXT NOT NULL DEFAULT 'watching',
  notes_enc       TEXT,
  last_checked_at TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS employer_watchlist_user_idx ON employer_watchlist (user_id, created_at);

CREATE TABLE IF NOT EXISTS employer_signals (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  watch_id    TEXT NOT NULL REFERENCES employer_watchlist(id) ON DELETE CASCADE,
  summary_enc TEXT NOT NULL,
  source_ref  TEXT,
  observed_at TIMESTAMPTZ NOT NULL,
  -- low | medium | high
  confidence  TEXT NOT NULL DEFAULT 'low',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS employer_signals_watch_idx ON employer_signals (user_id, watch_id, observed_at);
