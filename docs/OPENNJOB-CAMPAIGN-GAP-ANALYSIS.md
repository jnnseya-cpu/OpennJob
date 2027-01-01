# OpennJob campaign — Phase 0 gap analysis and non-regression baseline

This is the Phase 0 deliverable required by `docs/OPENNJOB-CAMPAIGN-SPEC.md` §11 before any feature
code. It records the inspected checkout, the baseline checks, a crosswalk of the 17
requirements (JH-01–17) to the existing OpenNJob implementation, the gaps, the
non-regression tests that protect current behaviour, and a safe additive migration
sequence.

It is a living document: each phase updates the crosswalk and the traceability file
(`docs/OPENNJOB-CAMPAIGN-TRACEABILITY.md`).

## 1. Inspected checkout

- Branch: `claude/busy-fermat-9hhn11`
- Commit at audit: `d60d805` ("Open to all sectors/countries; welcome credit and top-up tiers")
- Working tree: clean at audit (spec + this file added during Phase 0).
- Node/workspaces: Node ≥20 (built on 22), npm workspaces (`packages/core`, `apps/api`,
  `apps/web`, `apps/extension`, plus the separate JNN-R workspaces `apps/jnn-api`,
  `apps/jnn-web`, `packages/jnn-core`). OpennJob campaign touches **only** the OpenNJob
  candidate workspaces (`packages/core`, `apps/api`, `apps/web`, `apps/extension`).

## 2. Baseline checks (actual results at audit)

| Check | Command | Result |
|---|---|---|
| Build | `npm run build` | ✅ pass (core → api → extension → web static export) |
| Typecheck | `npm run typecheck` | ✅ pass (all workspaces, tests included) |
| Unit + API | `npx vitest run` | ✅ 1180 passed, **137 skipped** |
| PostgreSQL | `npm run test:pg` | ⛔ **not runnable in this sandbox** — no `initdb`/`pg_ctl`/`postgres` binary. The 137 skips above are exactly the PostgreSQL suites (they skip without `DATABASE_URL`). To be run on an environment with PostgreSQL before the release gate. |
| E2E | `npm run test:e2e` | harness available (Chromium at `/opt/pw-browsers`, `PLAYWRIGHT_BROWSERS_PATH` set); full run deferred to the Phase 5 gate. |

"137 skipped" is reported as skipped, never "passed" (CLAUDE.md rule 8). PostgreSQL
parity is verified via the repository contract test, which runs against both stores when
a database is present; it must be run on a PostgreSQL-capable environment before release.

## 3. Existing implementation surface (what we reuse, never fork)

| Area | Existing location | Reused by OpennJob campaign as |
|---|---|---|
| Domain core | `packages/core/src/{types,matching,preferences,search,packs,passport,tailoring,statement,interview,interview-docs,screening,work-rights,own-answers,pay,outcomes}.ts` | canonical domain; campaign/evidence/priority logic added in new `career-*.ts` modules that consume these |
| Safety core | `packages/core/src/policy.ts` (`decide()`), `fields.ts` | unchanged; every new document/suggestion passes it exactly; no alternative auto-submit |
| Billing | `packages/core/src/billing.ts` (rate card, credit ledger, `priceTokens`/`priceAcus`, `PaymentGatewayPort`), `usage.ts` (`computeAcu`, ACU ceilings) | quote/reserve/reconcile additive AI work on the same ledger; no new wallet/gateway |
| AI | `packages/core/src/llm.ts` (`LlmPort`, `FakeLlm`), `criteria-llm.ts`, metering in `usage.ts` | new bounded prompt modules call the same metered `LlmPort`; no new provider |
| Persistence | `packages/core/src/repository.ts` (`Repository` interface + `InMemoryRepository`), `apps/api/src/postgres.ts` (`PostgresRepository`), `apps/api/test/repository.contract.ts` | add scoped methods to the interface + both stores + contract; encrypted payloads |
| Schema | `db/migrations/NNN_*.sql` (last applied `010_admins.sql`), checksummed runner | forward-only new migrations from `011_` upward; never edit an applied file |
| Crypto | `apps/api/src/crypto.ts` (`FieldCipher`, AES-256-GCM, `OPENNJOB_DATA_KEY`) | every new personal-data column encrypted with a column+user context string |
| Accounts | `apps/api/src/account.service.ts` (register/login/verify/reset/**export**/**delete**), `auth.guard.ts` (`AccessTokenGuard`, `@CurrentUser`, `@Public`, `@EmployerRoute`) | reuse authenticated subject; export/delete extended to every new table |
| Application engine | `apps/api/src/services.ts` (`OpennJobService`: `createApplication`, `runAgent`, `editStatement`, `confirmApplication`, `markSubmitted`, `recordOutcome`, `automaticBar`, `automaticOrder`, `interviewRates`, `billing`) | canonical engine; campaign sidecar links to it, never forks submission |
| Application execution | `apps/api/src/applying.service.ts` (standing auth, pause/limits, route checks, email corroboration, queue, receipts); `apps/extension` MV3 | unchanged; new outreach is draft/copy-only in first release; no new extension permissions |
| Scheduler | `apps/api/src/scheduler.ts` (London-time 06:00 discovery / 09:00 report / 03:00 retention; `claimOnce`; restart-safe) | extended with campaign planning, due reminders, weekly diagnosis; no second scheduler |
| Notifications | `apps/api/src/notifications.ts`, `packages/core/src/notifications.ts` (catalogue + channel prefs) | add campaign notification definitions on the same channels; no new vendor |
| Sources | `packages/core/src/sources/`, `docs/sources.md` register, `sources-register.test.ts` | opportunity radar + capture on top; runtime source-policy gate; no new paid provider |
| Frontend | `apps/web` (Next 14 static export; `AppShell`, pages `profile/matches/review/tracker/interview/notifications/account`; `src/lib/api.ts` single client; `@core/web`) | add a flag-gated command-centre route + contextual sections; existing pages unchanged flag-off |
| Tests | `apps/api/test/{repository.contract,isolation,config}.ts`, `apps/web/test/e2e`, extension policy tests, `packages/core/test/boundaries.test.ts` | add tests in the same frameworks; never weaken existing |

## 4. Requirements crosswalk (JH-01–17)

Legend: **Reuse** = satisfied by existing code we extend; **New** = net-new additive code;
**Gap** = not present today.

| Req | Summary | Existing anchor | Status / plan | Phase |
|---|---|---|---|---|
| JH-01 | Campaign control + objectives | `Profile.preferences`, modes/standing auth | **New** `career_campaigns` + CareerService; reuse preferences; never touches min-score/auto policy | 1 |
| JH-02 | Evidence vault, claim-level | `Profile.cvText`, `cv.ts` intake, `FieldCipher` | **New** `career_cv_revisions` + `evidence_claims`; `cvText` stays master for old flows | 1 |
| JH-03 | Positioning / target tracks | `search.ts` `titlesFromCv`/`searchPlan`, `packs.ts` | **New** positioning wizard over claims; explicit titles override | 2 |
| JH-04 | Opportunity radar + capture | `sources/`, `applyFromLink`, `refreshJobs` | **New** capture + source-policy registry; reuse adapters; no new paid provider | 1 (capture) / 4 (signals) |
| JH-05 | Normalise / dedupe / freshness | existing normaliser + `dedupe` | **Reuse + New** opportunity snapshot with provenance/freshness states | 1 |
| JH-06 | Two scores (match + priority) | `matching.ts` `matchJob` (unchanged) | **New** deterministic `career-priority.ts`; advisory only | 2 |
| JH-07 | Vacancy intelligence map | `criteria-llm.ts`, `matchJob` evidence | **New** bounded LLM map, Zod-validated, cached | 2 |
| JH-08 | Employer watchlist/signals | target employers on profile | **New** `employer_watchlist`/`employer_signals`; signal≠vacancy | 4 |
| JH-09 | Application Studio, versioned pack | `tailoring.ts` `tailorCvForJob`+`traceCheck`, `statement.ts`, `createApplication` | **Reuse + New** `career_documents`; existing trace gate + claim verifier | 2 |
| JH-10 | Campaign timeline | application statuses + `events.ts` EventBus | **New** `campaign_application_links` + `campaign_milestones`; never mutate old state | 1 |
| JH-11 | Relationship CRM | (none) | **New** `career_contacts`/`relationship_activities`; drafts-only outreach | 3 |
| JH-12 | Follow-up scheduler/planner | `scheduler.ts` `claimOnce` | **New** `campaign_tasks` on existing scheduler; working-day math | 3 |
| JH-13 | Interview Intelligence Room | `interview.ts`, `interview-docs.ts` | **Reuse + New** `interviews_extended`/`star_examples` | 3 |
| JH-14 | Outcome / bottleneck diagnosis | `outcomes.ts`, `interviewRates` | **New** `career-metrics.ts` deterministic funnel + optional LLM | 4 |
| JH-15 | Offers / employment conversion | `pay.ts` units | **New** `career_offers`; deterministic gross comparison only | 4 |
| JH-16 | Executive dashboard + export | existing pages + account export | **New** command centre + `career_weekly_reviews`; CSV-injection-safe export | 4 |
| JH-17 | Privacy/security/cost/control | `auth.guard`, `FieldCipher`, `isolation.test`, retention job, `SafeExceptionFilter` | **Reuse + New** every route isolation-tested; export/delete/retention extended | 1 (foundation) → all |

## 5. Existing production blockers that remain blockers (from GO-LIVE / sources)

OpennJob campaign does not clear any of these; it must not claim to.

- `docs/sources.md`: most source terms are **unchecked**; some response shapes unverified
  against live APIs. New module must gate on a source-policy registry and never enable a
  source just because its endpoint responds.
- APP-9 (a supervised real submission), DIS-2 (live recordings), REP-4 (SPF/DKIM),
  DP-3/4/6, NFR-6/7/8 remain open per `docs/traceability.md`.
- No real payment has been taken (Stripe needs the owner's live keys).
- The product is a **tested codebase, not a launched product** (CLAUDE.md). New copy must
  not describe it as production-ready where a step is unverified.

## 6. Non-regression guarantees (what protects current behaviour)

1. **Default-off feature flag** `OPENNJOB_CAREER_CAMPAIGN_ENABLED` (+ subflags). With the
   flag off, no new route is reachable and no new scheduler work runs (JH-T02, JH-T51).
2. **`policy.ts` untouched** — the ~68k/25k-combination sweeps and the extension bundle
   continue to pass unchanged (JH-T04, JH-T50).
3. **`matchJob` untouched** — existing score/eligibility/threshold/adaptive bar identical
   for the same inputs; priority score is separate and advisory (JH-T04, JH-T21).
4. **Existing modes / standing auth / caps / email corroboration unchanged** (JH-T05).
5. **Repository contract** runs against both stores; new methods added to both (JH-T07).
6. **Additive, forward-only migrations**; applied checksums preserved; rerun idempotent;
   old rows preserved (JH-T08).
7. **Isolation test** gains every new private route (JH-T06); nothing reads userId from
   body/query/path.
8. **Account export/deletion** extended to every new table; retention covers caches/tasks
   (JH-T45, JH-T46).
9. **No new paid vendor / hosting / gateway / AI subscription** (Definition of Done).

## 7. Safe additive migration sequence

1. `011_career_campaign.sql` — `career_campaigns`, `career_cv_revisions`, `evidence_claims`,
   `opportunity_records`, `campaign_application_links`, `campaign_milestones` (Phase 1).
   All nullable/defaulted so old readers are unaffected; indexes on `(user_id,…)`.
2. `012_career_intelligence.sql` — `opportunity_analyses`, `career_documents`,
   `source_policy_records` (Phase 2).
3. `013_career_relationships.sql` — `career_contacts`, `relationship_activities`,
   `campaign_tasks`, `interviews_extended`, `star_examples` (Phase 3).
4. `014_career_market.sql` — `employer_watchlist`, `employer_signals`, `career_offers`,
   `career_weekly_reviews`, `career_ai_runs` (Phase 4).

Each migration: additive only; never edit an applied file; validate against a synthetic
old DB; apply twice (idempotent); test concurrent startup; demonstrate on a disposable DB.
No production migration without the owner's go-ahead.

## 8. Conflicts with CLAUDE.md and how they are resolved (no rule weakened)

- **Declarations / sensitive fields (rules 1–3):** the vault never stores or answers a
  declaration; OD-5/OD-6/OD-7 remain the only sources. Evidence claims are ordinary career
  facts, candidate-confirmed, never declarations.
- **No auto-submit expansion (rule 3):** new outreach is draft/copy-only; the only
  automatic send stays the existing corroborated email-apply path under existing policy.
- **No ToS evasion (rules 4–5):** source-policy registry gates every source; unchecked =
  off; no scrape/stealth; SSRF guard on user URLs.
- **No personal data in logs/events (rule 6):** events carry ids/counters only; payloads
  encrypted; AI context minimised.
- **User-scoped queries (rule 7):** every new route uses `@CurrentUser()` and is added to
  `isolation.test.ts`.
- **Honesty (rule 8):** skipped PostgreSQL/e2e runs disclosed; no fake data; GO-LIVE stays
  authoritative for open blockers.
