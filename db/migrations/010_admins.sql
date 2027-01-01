-- Platform administrators: a SEPARATE identity realm from users.
--
-- An admin is never a user and a user is never an admin; their access tokens carry
-- different audiences, so one realm's token never opens the other's routes. Admins manage
-- the whole platform (OpennJob and, in future, JNN Workforce Solutions). The owner's own
-- account stays an ordinary user row in `users`; administration is this separate account.
--
-- Admins are created by invite/seed only, never by public registration. MFA (TOTP) is
-- required before a full admin token is issued. The TOTP secret is encrypted at rest with
-- the field cipher (context admin.mfa:<id>), like other secret values. This table holds no
-- personal data and is not referenced by any user row.
CREATE TABLE admins (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  mfa_secret    TEXT,
  mfa_enabled   BOOLEAN NOT NULL DEFAULT false
);
