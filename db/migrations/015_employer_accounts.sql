-- Employer accounts and job-posting packages (owner request, employers pay to post).
--
-- A SEPARATE identity realm from users and admins: an employer is never a candidate and never
-- an admin, and carries its own access-token audience, so one realm's token never opens
-- another's routes. Employers register publicly, confirm their e-mail, buy packages of
-- job-post credits, and spend one credit per job they post to the board (a 30-day listing).
--
-- This realm holds no candidate personal data. The whole feature is gated by
-- OPENNJOB_EMPLOYER_ACCOUNTS_ENABLED in the API; the tables exist whether or not it is on.
-- E-mail verification uses a stateless signed token (no token table): see apps/api/src/auth.ts.

CREATE TABLE employers (
  id             TEXT PRIMARY KEY,
  email          TEXT NOT NULL UNIQUE,      -- lower case; independent of users and admins
  password_hash  TEXT NOT NULL,
  company_name   TEXT NOT NULL,             -- shown on the employer's job posts
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  email_verified BOOLEAN NOT NULL DEFAULT false
);

-- An employer's job-posting credit ledger. The balance is the sum of `posts`. A credit is one
-- job post (a 30-day listing), not money. `reference` is a short code only (a package id, the
-- free-post grant reason, a gateway event id, or the id of the job a post was spent on).
CREATE TABLE employer_post_entries (
  id           TEXT PRIMARY KEY,
  employer_id  TEXT NOT NULL REFERENCES employers(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('purchase', 'grant', 'post', 'refund', 'adjustment')),
  posts        INTEGER NOT NULL,            -- positive adds credits; negative spends them
  reference    TEXT NOT NULL,
  at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX employer_post_entries_employer_idx ON employer_post_entries (employer_id, at DESC);
-- A settled purchase and the one-time free-post grant each credit once, per employer: the
-- gateway event id (purchase) is globally unique and the free-post reference is fixed, so a
-- replayed webhook or a second free-post claim is rejected here.
CREATE UNIQUE INDEX employer_post_entries_credit_once_idx
  ON employer_post_entries (employer_id, reference)
  WHERE kind IN ('purchase', 'grant');

-- Links a posted job to the employer account that posted it, with its 30-day listing window.
-- Kept apart from the jobs table so discovery and the existing shared-key POST /employer/jobs
-- route are untouched; the job row itself is an ordinary source='employer' job.
CREATE TABLE employer_job_posts (
  id           TEXT PRIMARY KEY,
  employer_id  TEXT NOT NULL REFERENCES employers(id) ON DELETE CASCADE,
  job_id       TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  posted_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL
);
CREATE INDEX employer_job_posts_employer_idx ON employer_job_posts (employer_id, posted_at DESC);
