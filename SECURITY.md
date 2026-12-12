# Security policy

OpennJob holds sensitive personal data — CVs, contact details, a credential passport,
and supporting statements — and acts on people's behalf in formal job applications. We
take its security seriously and would rather hear about a problem than read about it.

## No system is unbreakable

We do not claim OpennJob is impenetrable, and you should distrust any service that claims
it of itself. Security here is **layered defence that is measured and kept up to date**,
not a one-time guarantee. New vulnerabilities are disclosed every week; our defence is a
process that keeps finding and fixing them, plus honest disclosure when something gets
through.

## Reporting a vulnerability

If you believe you have found a security vulnerability, please report it privately:

- **Preferred:** open a [private security advisory](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)
  on this repository (the "Report a vulnerability" button under the Security tab).
- **Or e-mail:** `security@` — *(set this to a monitored address before go-live; do not
  publish a personal address here.)*

Please include enough detail to reproduce the issue, and give us a reasonable chance to
fix it before any public disclosure. We will acknowledge your report, keep you informed,
and credit you if you would like.

Please do **not**: run automated scanners against a live deployment without arranging it
first, access or modify data that is not yours, or run denial-of-service tests. Those
harm real people's data; they are not welcome and may be unlawful.

## What we do to protect data

These are the controls in place today (see `CLAUDE.md` and `apps/api/` for the code):

- **Encryption at rest.** CV text, credential passports and supporting statements are
  encrypted with AES-256-GCM (`FieldCipher`), each field bound to its column and owner.
- **Per-user isolation.** Every query on personal data is scoped by the authenticated
  user id, never by anything in a request body, query or path. A test
  (`apps/api/test/isolation.test.ts`) fails if a route is added without it.
- **Authentication.** Passwords are bcrypt-hashed; access is by signed, expiring JWT;
  `/auth/*` is rate-limited per address and per e-mail.
- **Transport and headers.** `helmet`, a strict CORS allow-list, and a request body limit.
- **Input validation.** Every request body is validated against a strict schema (unknown
  keys are rejected).
- **Least privilege.** The container runs as a non-root user and refuses to start without
  its secrets. The browser extension requests host access one site at a time.
- **No secrets in the repository.** `.env` is git-ignored; a CI secret scan checks the
  whole history.

## Automated checks

- **`.github/workflows/ci.yml`** — type-checking and the full test suite (unit, API,
  PostgreSQL, end-to-end) on every change.
- **`.github/workflows/security.yml`** — dependency audit (a high/critical vulnerability
  in a shipped dependency fails the build) and a secret scan, on every change and weekly.
- **`.github/dependabot.yml`** — automated pull requests to update vulnerable or outdated
  dependencies.

These catch the **known**. They do not catch the unknown — that still needs human review
and, before any real launch, an independent penetration test. See `GO-LIVE.md` for what is
and is not yet done.

### Accepted findings

The dependency-audit gate (`scripts/audit-prod.mjs`) carries one written exception:

- **`next` and `postcss`** (high/critical advisories). The web app is a **static export**
  (`next build` with `output: 'export'`): no Next.js server runs in production — no Image
  Optimizer, Server Actions, middleware, rewrites, SSR/RSC server or WebSocket upgrades — so the
  Next.js server-side advisories are not reachable in this deployment, and `postcss` is a
  build-time CSS tool pulled in only by Next. The only published fix is a major upgrade to
  `next@16`, which is deferred. This is revisited whenever Next.js is upgraded. A high or critical
  advisory in **any other** shipped dependency still fails the build.

## Scope

This policy covers the code in this repository. It is a tested codebase, not a launched
product, and has never been used against a real employer's website.
