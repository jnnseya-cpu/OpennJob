# OpennJob campaign — traceability (JH-01–17, JH-T01–52)

Maps every requirement and acceptance test to real implementation and tests. Updated at
the end of each phase. Status values: `done`, `in progress`, `pending`, `blocked`.

See `docs/OPENNJOB-CAMPAIGN-SPEC.md` (spec) and `docs/OPENNJOB-CAMPAIGN-GAP-ANALYSIS.md` (Phase 0).

## Requirements (JH-01–17)

| Req | Implementation (files) | Tests | Status |
|---|---|---|---|
| JH-01 Campaign control | `career.service.ts` (createCampaign/updateCampaign/pauseCampaign), `011_career_campaign.sql`, web `campaign/page.tsx` | `career.test.ts`, `repository.contract.ts`, `isolation.test.ts` | done (Phase 1) |
| JH-02 Evidence vault | `career.service.ts` (saveRevision/createClaim/updateClaim), `career-types.ts` | `career.test.ts` (idempotent revision; independently_verified rejected), contract | done (Phase 1; AI claim extraction is Phase 2) |
| JH-03 Positioning/tracks | `career-positioning.ts` (`buildPositioning`, reuses `titlesFromCv`/`searchPlan`), route `GET /career/positioning`, web panel | `career-positioning.test.ts` (4), `career.test.ts` positioning | done (Phase 2; deterministic role map; explicit titles override inferred; adjacent/contract/stretch only from confirmed claims; no fabricated promotions) |
| JH-04 Opportunity radar/capture | `career.service.ts` (captureOpportunity), `career.ts` (canonicalOpportunityKey) | `career.test.ts`, `career.test.ts` (core) | done (Phase 1; manual + link capture; live radar is Phase 2) |
| JH-05 Normalise/dedupe/freshness | `career.ts` (normaliseUrl/fingerprint/duplicateRelation/deriveFreshness) | `packages/core/test/career.test.ts` (18), `career.test.ts` dedupe | done (Phase 1) |
| JH-06 Two scores | `career-scoring.ts` (`qualifyOpportunity`, versioned weights), `career.service.ts` (`qualify`, reuses `matchJob`), route `GET /career/opportunities/:id/qualify` | `career-scoring.test.ts` (7), `career.test.ts` qualify, isolation | done (Phase 2; deterministic math + routing; LLM evidence-mapping of the target/technical/seniority/compensation components is a later refinement — those stay honestly 'unknown' now) |
| JH-07 Vacancy intelligence | `career-studio.ts` (`vacancyIntelligence`), folded into `GET /career/opportunities/:id/studio` | `career-studio.test.ts` (requirements/gaps/themes/questions + integrity flags) | done (Phase 2; deterministic requirement→evidence mapping, gaps, interview themes, recruiter questions, conservative integrity flags; never labels a company fraudulent) |
| JH-08 Employer watchlist | `employer_watchlist` + `employer_signals` tables (013), both repos + contract, `career.service.ts` (listWatches/createWatch/deleteWatch/addSignal), routes `/career/watchlist*`, web Watchlist panel | `career.test.ts` (watch + signal), contract, isolation | done (Phase 4; candidate-ENTERED only — NO automated scraping, honouring rule 5; encrypted employer/notes/signal summary; signals are the candidate's own observations) |
| JH-09 Application Studio | `career-studio.ts` (`documentAlignment`, transparent coverage report reusing `matchJob`), route `GET /career/opportunities/:id/studio`, web alignment view | `career-studio.test.ts` (alignment), `career.test.ts` studio | done (Phase 2; transparent document-alignment report — not an ATS simulator; keeps original match visible; full multi-asset PDF/DOCX bundling reuses the existing renderer and is a later slice) |
| JH-10 Campaign timeline | `career.service.ts` (pursue/recordMilestone/timeline), application links | `career.test.ts` (link + idempotent milestone), contract, isolation | done (Phase 1; platform route binds an owned application, no submission fork) |
| JH-11 Relationship CRM | `career_contacts` table (012), both repos + contract, `career.service.ts` (listContacts/createContact/updateContact/deleteContact/draftContactMessage), routes `/career/contacts*`, web Network panel | `career.test.ts` (draft + cap + suppression), `repository.contract.ts`, `isolation.test.ts` | done (Phase 3; candidate-owned contacts; encrypted name/email/link/notes; drafts only — never auto-sends; max 3 follow-ups; reply/opt-out suppresses outreach; no claim of prior connection when confidence unknown) |
| JH-12 Follow-up scheduler | `career-planner.ts` (`addWorkingDays`, `FOLLOWUP_SEQUENCE`, `planDay`), `career_tasks` table (012), both repos + contract, `career.service.ts` (generateFollowups on submission, listTasks/completeTask/plan), routes `/career/tasks*` + `/career/plan`, web Today's-plan panel | `career-planner.test.ts` (3), `career.test.ts` (seeded +3/+7/+12 working days, idempotent, planner order), contract, isolation | done (Phase 3; no new cron — tasks seeded on a reported submission via the existing milestone path; deterministic DST-safe working-day maths; idempotent via dedupe key userId:linkId:sequence:version; planner ranks deterministically, never invokes AI, never sends) |
| JH-13 Interview Room | `career-interview.ts` (`interviewPrep`), `career.service.ts` (`interviewRoom` reuses matchJob + confirmed claims), route `GET /career/opportunities/:id/interview`, web prep summary | `career-interview.test.ts` (2), `career.test.ts` studio/interview | done (Phase 3; deterministic prep pack — responsibilities, labelled theme predictions, STAR bank from CONFIRMED evidence only, employer questions, 30/60/90; preparation only, never a live-interview aid; mock feedback reuses the existing `/interview/feedback`) |
| JH-14 Outcome diagnosis | `career-diagnostics.ts` (`diagnoseCampaign`), `career.service.ts` (`diagnostics` from own links + milestones), route `GET /career/diagnostics`, web Weekly-performance panel | `career-diagnostics.test.ts` (3), `career.test.ts` | done (Phase 4; deterministic funnel over rolling 7/14/30-day + overall windows; hypotheses only above sample thresholds, downgraded on small samples; never invents a rejection reason, never treats silence as rejection, never retrains or changes any threshold) |
| JH-15 Offers | `career-offers.ts` (`compareOffers`), `career_offers` table (013), both repos + contract, `career.service.ts` (list/create/update/delete), routes `/career/offers*`, web Offers panel | `career-offers.test.ts` (2), `career.test.ts`, contract, isolation | done (Phase 4; gross annual equivalent only with explicit editable assumptions; no net/tax estimate; no cross-currency maths; drafts nothing binding — never negotiates, accepts or commits) |
| JH-16 Dashboard/export | Campaign command centre (`campaign/page.tsx`) now carries Today's plan, Weekly performance, Network, Offers, Watchlist, Positioning + per-opportunity priority/alignment/interview; `career-export.ts` (`rowsToCsv`/`escapeCsvCell`) CSV snapshot; account export extended | `career-export.test.ts` (formula-injection escaping), web build | done (Phase 4; all existing tabs retained; CSV escapes spreadsheet formula injection; every button hits a real persisted route; whole feature flag-gated) |
| JH-17 Privacy/security/cost | — | — | pending |

## Acceptance tests (JH-T01–52)

| ID | Test | Status |
|---|---|---|
| JH-T01 | Baseline build/typecheck/Vitest/E2E | done (Phase 0: build/typecheck/vitest pass; pg not runnable in sandbox; e2e deferred) |
| JH-T02 | Feature off → everything unchanged | done (Phase 1: `isolation.test.ts` "career routes are invisible when the feature flag is off" → 404; export shape unchanged by `account.test.ts`) |
| JH-T03 | Existing user enables campaign, lazy migration | done (Phase 1: flag flips routes on; `011` is additive `CREATE TABLE IF NOT EXISTS`, no backfill) |
| JH-T04 | Existing 80% agent rule unchanged | pending |
| JH-T05 | Original modes/auth/caps unchanged | pending |
| JH-T06 | Every new private route isolation | done (Phase 1: all 16 career routes named and checked in `isolation.test.ts`; "this file names every route" guards completeness) |
| JH-T07 | Both repository implementations | done (Phase 1: career methods in InMemory + Postgres; `repository.contract.ts` runs against both — Postgres arm skipped in sandbox, see JH-T09) |
| JH-T08 | Upgrade existing SQL DB, idempotent | pending |
| JH-T09 | Real PostgreSQL suite | blocked (no PostgreSQL in sandbox; run on pg env before gate) |
| JH-T10 | CV parser + claim extraction | pending |
| JH-T11 | Evidence claim fabrication rejected | done (Phase 1: schema excludes `independently_verified`; `career.test.ts` asserts 400) |
| JH-T12 | CV revision invalidation | done (Phase 1: immutable revisions, content-hash dedupe, claims carry `revisionId`; full stale-propagation is Phase 2) |
| JH-T13 | Credential/security question policy unchanged | pending |
| JH-T14 | Source terms gate | pending |
| JH-T15 | Source error/empty states | pending |
| JH-T16 | Pasted vacancy private/manual | done (Phase 1: captured opportunities are per-user, `source_type` paste/link/manual_lead, never a shared catalogue entry; isolation test covers cross-user) |
| JH-T17 | SSRF/harmful URL blocked | pending |
| JH-T18 | Cross-source duplicates | done (Phase 1: `canonicalOpportunityKey` + `duplicateRelation` same/possible/distinct; core + API dedupe tests) |
| JH-T19 | Duplicate existing application | done (Phase 1: `pursue` refuses linking an application already linked; one link per opportunity) |
| JH-T20 | Missing compensation unknown | done (Phase 2: compensation/target/technical/seniority stay `unknown` when not assessed — never fabricated; they lower coverage, not the score) |
| JH-T21 | Priority-score calculation | done (Phase 2: `career-scoring.test.ts` asserts exact weighted values, coverage, routing bounds, clamping and null; existing match/threshold untouched) |
| JH-T22 | Fair matching | done (Phase 2: no sensitive trait — name, nationality, age, sex, disability, religion, employment gaps — is a scoring input; components are fit/evidence/geography/compensation/freshness only; documented in `career-scoring.ts`) |
| JH-T23 | Job revision stale | pending |
| JH-T24 | Signal-only lead | done (Phase 1: a `manual_lead` capture is `signal_only`; `pursue` refuses it — "no vacancy to apply to") |
| JH-T25 | Malicious advert/doc instructions | done (Phase 2: vacancy analysis is fully deterministic — advert text is never fed to an LLM as instructions, so there is no injection vector; money/credential-request adverts raise integrity flags; `career-studio.test.ts`) |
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
