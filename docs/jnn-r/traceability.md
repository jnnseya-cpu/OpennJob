# JNN-R traceability (v7 acceptance matrix)

This maps the shared pack's v7 platform acceptance cases (`acceptance_matrix_v7.csv`,
R-T01–R-T117) to the code that implements each behaviour and the automated tests that
exercise it.

**Honesty note (CLAUDE.md rule 8).** The 117-row acceptance matrix ships
`execution_status = NOT_EXECUTED`. Those are *platform* acceptance cases: they require a
real environment — a live geocoder, an email/SMS provider, a browser/mobile UI, real
client/candidate UAT, and authorised legal/equality sign-off — none of which exist here.
This repository has **never been run against a real employer, candidate, provider or
browser**. What *is* verified is the deterministic domain logic and the REST behaviour of
the JNN-R API, by the automated unit and API suites listed below (`npm test`, PostgreSQL
tests skipped without `DATABASE_URL`). A row marked "engine/API covered" means its core
rule is proven in code; it does **not** mean the end-to-end platform case has been
executed. Rows marked "UAT only" have no automated coverage and need a real-world check.

## Where each requirement lives

| Area | Implementation | Automated tests |
|---|---|---|
| Shared boundaries (no VERYX product id, no applicant billing, AI gateway) | `packages/jnn-core/src/{products,ai-request,bridge}.ts` | `packages/jnn-core/test/{products,ai-request,bridge}.test.ts` |
| CRM, requisitions, quote/ad/rubric approvals (R-T01–R-T05) | `apps/jnn-api/src/{crm,requisition,approvals}.service.ts` | `apps/jnn-api/test/crm.test.ts` |
| Public board + application intake (R-T04/R-T06/R-T19/R-T30/R-T41) | `apps/jnn-api/src/{job,application}.service.ts`, `public.controller.ts` | `apps/jnn-api/test/jobs.test.ts` |
| Fair CV matching, prohibited-criteria flags (R-T03/R-T07/R-T08/R-T09/R-T12) | `packages/jnn-core/src/{matching,fairness}.ts` | `packages/jnn-core/test/{matching,fairness}.test.ts` |
| Evidence intake, Test Studio, marking (R-T31–R-T36) | `apps/jnn-api/src/{studio,assessment-delivery,marking}.service.ts` | `apps/jnn-api/test/studio.test.ts` |
| Composite assessment, packet, human review, interviews (R-T35–R-T40) | `packages/jnn-core/src/{assessment,pipeline,lifecycle}.ts`, `apps/jnn-api/src/assessment.service.ts` | `packages/jnn-core/test/assessment*.test.ts`, `apps/jnn-api/test/assessment*.test.ts` |
| Offers, placement handoff, redeploy, reporting (R-T15/R-T16/R-T21/R-T22) | `apps/jnn-api/src/{offer,placement,reporting}.service.ts` | `apps/jnn-api/test/placement.test.ts` |
| Shared identity, comms, DSAR/erasure, challenge (R-T23–R-T29/R-T43) | `apps/jnn-api/src/{comms,privacy}.service.ts` | `apps/jnn-api/test/comms-privacy.test.ts` |
| **V5 five-domain assessment** (R-T66–R-T69) | `packages/jnn-core/src/assessment-v2.ts`; `apps/jnn-api/src/permanent.service.ts` (blueprint v2) | `packages/jnn-core/test/assessment-v2.test.ts`, `apps/jnn-api/test/permanent.test.ts` |
| **V5 local 30-mile clearance** (R-T78–R-T85) | `packages/jnn-core/src/local.ts`; `apps/jnn-api/src/local.service.ts` | `packages/jnn-core/test/local.test.ts`, `apps/jnn-api/test/local.test.ts` |
| **V5 integrity (self-administered, no auto-adverse)** (R-T70–R-T77) | `packages/jnn-core/src/integrity.ts`; `apps/jnn-api/src/integrity.service.ts` | `packages/jnn-core/test/integrity.test.ts`, `apps/jnn-api/test/integrity.test.ts` |
| **V5 permanent routes + fees + transfer** (R-T54–R-T65) | `packages/jnn-core/src/{routes,fees}.ts`; `apps/jnn-api/src/permanent.service.ts` | `packages/jnn-core/test/{routes,fees}.test.ts`, `apps/jnn-api/test/permanent.test.ts` |
| **V6 work arrangement + faceted search + saved alerts** (R-T86–R-T103) | `packages/jnn-core/src/{work-arrangement,job-search}.ts`; `apps/jnn-api/src/discovery.service.ts` | `packages/jnn-core/test/{work-arrangement,job-search}.test.ts`, `apps/jnn-api/test/discovery.test.ts` |
| **V7 pay publication + pricing/solvency gate** (R-T104–R-T117) | `packages/jnn-core/src/{pay-publication,pricing}.ts`; `apps/jnn-api/src/discovery.service.ts` (pay gating) | `packages/jnn-core/test/{pay-publication,pricing}.test.ts`, `apps/jnn-api/test/discovery.test.ts` |
| Tenant + subject isolation (R-T19/R-T33/R-T52/R-T84) | `apps/jnn-api/src/access.ts` (`requireSameTenant`, subject checks) | `apps/jnn-api/test/isolation.test.ts` |

## Case-by-case status

Legend: **E** engine rule proven in `@jnn/core`; **A** REST behaviour proven in the
`@jnn/api` suite; **UAT** no automated coverage — needs a real environment.

| Case | Title (abbrev.) | Status | Note |
|---|---|---|---|
| R-T01–R-T02 | Fake vacancy / ambiguous pay gate | A | CRM approvals; pay gate adds V7 `pricing` |
| R-T03 | Prohibited rubric criteria | E+A | `fairness.ts` flags; human review never auto-scores |
| R-T04–R-T05 | Channel/spend, idempotent publish | A | channels NOT-CONNECTED → UNKNOWN, never fabricated |
| R-T06 | Accessible/assisted intake, no CV | A | intake mode recorded; never scored |
| R-T07–R-T09 | Irrelevant markers, prompt injection in CV | E | matching ignores; evidence text never an instruction |
| R-T10–R-T11 | Review SLA, accommodation, no recording | A / UAT | SLA state covered; live recording is UAT |
| R-T12 | Discriminatory/emotion/voice filter refused | E+A | no such fill value exists; refused |
| R-T13–R-T14 | Cross-tenant CV, reference dispute/challenge | A | isolation + challenge routes |
| R-T15–R-T17 | Offer/KID/quote, placement replay, VERYX off | A | idempotent; manual handoff is default |
| R-T18/R-T43 | Withdrawal, retention, DSAR/erasure, legal hold | A | erasure suspends membership, never deletes statutory records |
| R-T19 | Cross-tenant / cross-candidate read | A | `isolation.test.ts` |
| R-T20/R-T44/R-T100 | Budget/model outage | E / UAT | deterministic paths never depend on AI; live outage is UAT |
| R-T21–R-T22 | End-to-end temp, redeploy | A / UAT | API slices covered; full pilot is UAT |
| R-T23–R-T29 | Shared identity/token/comms | A / UAT | NOT-CONNECTED comms; live provider is UAT |
| R-T31–R-T42 | Studio, marking, packet, review, interview | E+A | deterministic marking + human gates |
| R-T45/R-T65 | Full temp / permanent pilots | UAT | end-to-end with real people |
| R-T46–R-T53 | Infra boundaries, deploy, code audit | UAT | platform/deployment checks |
| R-T54–R-T58 | Permanent/fixed-term/internal routes, offer | E+A | `routes.ts`, `permanent.service.ts` |
| R-T59 | £50k salary, 15% fee + VAT on start | E+A | exact pence proven in `fees`/`permanent` tests |
| R-T60–R-T64 | Milestone/rebate/transfer window (Reg 10) | E+A | `fees.ts`; transfer always flags human review |
| R-T66–R-T69 | Five-domain blueprint v2, V1↔V2 | E+A | `assessment-v2.ts`; gold vectors |
| R-T70–R-T77 | Anti-assistance integrity, no auto-adverse, no proctoring | E+A | `integrity.ts`; human adjudication only |
| R-T78–R-T85 | 30-mile local clearance, boundary, base choice | E+A | `local.ts` exact BigInt; 29.999/30.000/30.001 proven |
| R-T86–R-T89 | ONSITE/HYBRID/REMOTE publish, base-less remote | E+A | `work-arrangement.ts` contract guards |
| R-T90–R-T99 | Public faceted search, radius, saved alerts | E+A | `job-search.ts` reference cases; discovery API |
| R-T101–R-T103 | Mode change invalidation, malformed API, a11y | A / UAT | query validation + projection close; a11y/mobile is UAT |
| R-T104–R-T110 | Pay publication, umbrella funding, benefits, AWR | E+A | `pay-publication.ts`; undisclosed pay blocks publication |
| R-T111/R-T113 | Margin floor, cash/funding gap | E | `pricing.ts` exact vectors; gate holds new commitments only |
| R-T112/R-T114–R-T117 | Internal vs external fee, legacy pay, reservation, solvency | E / UAT | gate + commercial controls; real finance is UAT |

Nothing in this table authorises an automatic adverse decision, an automatic wage
withholding, or a live submission to a real employer: those remain human, by design.
