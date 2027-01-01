-- OpennJob - migration 014: OpennJob campaign outcome feedback (additive; spec JH-14 / JH-T39).
--
-- career_outcome_feedback records what actually happened to an application and any feedback, with an
-- explicit provenance label (explicit_feedback | candidate_observation | ai_hypothesis | unknown).
-- The platform never invents a reason for rejection and never treats silence ("no_response") as a
-- rejection: the disposition and any words are exactly what the candidate recorded. References
-- users(id) ON DELETE CASCADE and is removed by deleteCareerDataForUser in both repositories.
--
-- Personal data: feedback_text and stage are ENCRYPTED by the API (FieldCipher) before reaching
-- these TEXT columns. Non-sensitive metadata (disposition, provenance, dates) is stored in the clear
-- so the deterministic summary can group and order without decrypting.

CREATE TABLE IF NOT EXISTS career_outcome_feedback (
  id                  TEXT PRIMARY KEY,
  user_id             TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  application_link_id TEXT NOT NULL REFERENCES campaign_application_links(id) ON DELETE CASCADE,
  -- rejected | withdrawn | no_response | progressed | on_hold | other
  disposition         TEXT NOT NULL,
  -- explicit_feedback | candidate_observation | ai_hypothesis | unknown
  provenance          TEXT NOT NULL DEFAULT 'unknown',
  feedback_text_enc   TEXT,
  stage_enc           TEXT,
  occurred_at         TIMESTAMPTZ NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS career_outcome_feedback_user_idx ON career_outcome_feedback (user_id, occurred_at);
CREATE INDEX IF NOT EXISTS career_outcome_feedback_link_idx ON career_outcome_feedback (user_id, application_link_id);
