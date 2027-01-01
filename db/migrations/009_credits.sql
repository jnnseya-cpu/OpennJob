-- OpennJob - migration 009: pay-as-you-go credit ledger.
--
-- OpennJob is pay-as-you-go: AI usage is priced at a markup over the AI provider's cost and
-- paid from a prepaid credit balance. This table is that balance's ledger. A person's balance
-- is the sum of amount_minor over their rows (see creditBalanceMinor / balanceOf).
--
-- Not personal data: amounts are integer minor units (pence/cents) and `reference` is a short
-- code only (a purpose such as 'supporting-statement', or a grant reason). Never put a
-- statement, CV, contact detail or token here. Amounts are counters, like usage_records, so
-- they are not encrypted (a sum must be computable).

CREATE TABLE IF NOT EXISTS credit_entries (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- grant | topup | usage | refund | adjustment
  kind          TEXT NOT NULL,
  -- Minor units. Positive adds credit (grant/topup/refund); negative spends it (usage);
  -- either sign for an adjustment.
  amount_minor  BIGINT NOT NULL,
  -- ISO 4217, e.g. 'GBP'. One currency per deployment.
  currency      TEXT NOT NULL,
  -- A short code only, never personal data.
  reference     TEXT NOT NULL DEFAULT '',
  at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS credit_entries_user_idx ON credit_entries (user_id, at DESC);
