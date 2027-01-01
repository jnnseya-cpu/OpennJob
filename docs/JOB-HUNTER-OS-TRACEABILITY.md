# Job Hunter OS — traceability (JH-01–17, JH-T01–52)

Maps every requirement and acceptance test to real implementation and tests. Updated at
the end of each phase. Status values: `done`, `in progress`, `pending`, `blocked`.

See `docs/JOB-HUNTER-OS.md` (spec) and `docs/JOB-HUNTER-OS-GAP-ANALYSIS.md` (Phase 0).

## Requirements (JH-01–17)

| Req | Implementation (files) | Tests | Status |
|---|---|---|---|
| JH-01 Campaign control | — | — | pending |
| JH-02 Evidence vault | — | — | pending |
| JH-03 Positioning/tracks | — | — | pending |
| JH-04 Opportunity radar/capture | — | — | pending |
| JH-05 Normalise/dedupe/freshness | — | — | pending |
| JH-06 Two scores | — | — | pending |
| JH-07 Vacancy intelligence | — | — | pending |
| JH-08 Employer watchlist | — | — | pending |
| JH-09 Application Studio | — | — | pending |
| JH-10 Campaign timeline | — | — | pending |
| JH-11 Relationship CRM | — | — | pending |
| JH-12 Follow-up scheduler | — | — | pending |
| JH-13 Interview Room | — | — | pending |
| JH-14 Outcome diagnosis | — | — | pending |
| JH-15 Offers | — | — | pending |
| JH-16 Dashboard/export | — | — | pending |
| JH-17 Privacy/security/cost | — | — | pending |

## Acceptance tests (JH-T01–52)

| ID | Test | Status |
|---|---|---|
| JH-T01 | Baseline build/typecheck/Vitest/E2E | done (Phase 0: build/typecheck/vitest pass; pg not runnable in sandbox; e2e deferred) |
| JH-T02 | Feature off → everything unchanged | pending |
| JH-T03 | Existing user enables campaign, lazy migration | pending |
| JH-T04 | Existing 80% agent rule unchanged | pending |
| JH-T05 | Original modes/auth/caps unchanged | pending |
| JH-T06 | Every new private route isolation | pending |
| JH-T07 | Both repository implementations | pending |
| JH-T08 | Upgrade existing SQL DB, idempotent | pending |
| JH-T09 | Real PostgreSQL suite | blocked (no PostgreSQL in sandbox; run on pg env before gate) |
| JH-T10 | CV parser + claim extraction | pending |
| JH-T11 | Evidence claim fabrication rejected | pending |
| JH-T12 | CV revision invalidation | pending |
| JH-T13 | Credential/security question policy unchanged | pending |
| JH-T14 | Source terms gate | pending |
| JH-T15 | Source error/empty states | pending |
| JH-T16 | Pasted vacancy private/manual | pending |
| JH-T17 | SSRF/harmful URL blocked | pending |
| JH-T18 | Cross-source duplicates | pending |
| JH-T19 | Duplicate existing application | pending |
| JH-T20 | Missing compensation unknown | pending |
| JH-T21 | Priority-score calculation | pending |
| JH-T22 | Fair matching | pending |
| JH-T23 | Job revision stale | pending |
| JH-T24 | Signal-only lead | pending |
| JH-T25 | Malicious advert/doc instructions | pending |
| JH-T26 | Draft quality/trace | pending |
| JH-T27 | PDF/document output | pending |
| JH-T28 | Approval never submits | pending |
| JH-T29 | Manual submission distinct | pending |
| JH-T30 | Canonical receipt event once | pending |
| JH-T31 | Campaign pause | pending |
| JH-T32 | Follow-up working-day dates | pending |
| JH-T33 | Reply/rejection/opt-out cancels | pending |
| JH-T34 | Contacts ownership/provenance | pending |
| JH-T35 | Outreach single draft, no send | pending |
| JH-T36 | Interview snapshot | pending |
| JH-T37 | Offer units | pending |
| JH-T38 | Metrics counts | pending |
| JH-T39 | Rejection analysis labels | pending |
| JH-T40 | Billing no-credit fallback | pending |
| JH-T41 | AI duplicate/retry idempotency | pending |
| JH-T42 | AI timeout/incomplete JSON | pending |
| JH-T43 | Provider outage | pending |
| JH-T44 | Scheduler two instances | pending |
| JH-T45 | Account deletion covers new records | pending |
| JH-T46 | Export complete + CSV-injection-safe | pending |
| JH-T47 | Logging no PII | pending |
| JH-T48 | Mobile/desktop E2E journey | pending |
| JH-T49 | Notification preferences | pending |
| JH-T50 | Extension regression | pending |
| JH-T51 | Production flag default-off | pending |
| JH-T52 | Release checklist truthfulness | pending |
