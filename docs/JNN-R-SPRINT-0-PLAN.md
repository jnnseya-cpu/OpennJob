# JNN Workforce Solutions (JNN-R) — Sprint-0 plan

**Status: proposal for the owner's approval. No JNN code has been written, and this plan
changes no OpennJob production source.** It is the Sprint-0 deliverable the v3 requirements
mandate (`00 §10`, `03 §14.8`, `R53`): inspect the shared infrastructure read-only, map what
JNN-R may reuse, draw the hard boundary, and list what the owner must decide before any JNN
code is written.

Sources this plan is built from (provided by the owner, 1 January 2027):
`03_JNN_Workforce_Solutions_AI_Recruitment_Platform_Developer_Requirements_v3.md`,
`00_JNN_OpenNJob_Independent_Application_Architecture_v3.md`, and the developer pack
(JSON contracts, synthetic fixtures, `validate_jnn_assessment.py`, `validate_optional_bridge.py`,
and the 53-row acceptance matrix R-T01–R-T53).

## 1. What JNN-R is, in one paragraph

JNN-R is JNN Workforce Solutions' **own** recruitment operating system (ATS/CRM, full
pre-interview application and competency assessment, human shortlist/interview/offer, placement
handoff and ongoing staffing operations) for JNN's temporary-workforce business. It is a
**standalone, independently deployable application** that reuses OpennJob's **technical
infrastructure** only — not its product, domain model, or billing. It is **free to candidates**:
no credit, wallet, subscription, match threshold or pay-as-you-go gate from OpennJob ever touches
it. It is **not VERYX** and has **no** VERYX module, identity, provider, payroll or deployment
dependency; an external employer handoff is an optional B2B adapter that is **off by default** and
never a launch dependency. OpennJob's consumer pay-as-you-go product continues unchanged.

## 2. Non-negotiables carried into JNN-R

These mirror OpennJob's own safety core and the v3 boundary. They are design constraints, not
aspirations.

1. **Never debit a candidate.** No OpennJob credit debit/hold, wallet read, entitlement check,
   subscription or checkout in any JNN flow (`03 §14.1 R35`, `§15.4`, `R51`). JNN runs on its own
   internal recruitment budget.
2. **No VERYX anywhere.** No VERYX code, identity, provider, payroll or billing inside JNN-R or
   OpennJob; no JNN/OpennJob code inside VERYX (`R53`). The optional placement/status B2B adapter
   is the *only* approved machine-to-machine link, off by default.
3. **Meaningful human decisions.** AI produces evidence-linked *proposals*, never facts or final
   decisions. Shortlist, rejection, offer, right-to-work determination, and any consequential
   action are committed by an authorised human reviewing the underlying evidence (`00 §4`
   autonomy classes A0–A3; `R37`–`R42`). No autonomous rejection; incomplete testing never means
   reject.
4. **Separate identity realms.** Candidate/user accounts and staff/admin accounts are distinct
   (see §6). Verified account ≠ authorisation; JNN roles come from server-side membership, not a
   self-reported claim. Staff require invite + MFA.
5. **Untrusted external data.** CVs, job feeds, emails, attachments and websites are untrusted,
   including embedded instructions; retrieval is permission-filtered and PII-redacted *before* the
   model sees it (`00 §4`). This is the same posture OpennJob already takes in its extension and
   email-apply paths.
6. **No fabricated outcomes.** Never invent employer readiness, a start date, a payroll record, a
   delivery receipt or an assessment result. Provider/employer outages route to a manual queue and
   preserve deadlines (`00 §9`, `§15.5`).
7. **Statutory/payroll is out of scope.** JNN-R records recruitment, advertised pay basis, KID and
   handoff; the actual legal employer owns RTW clearance, payroll and statutory submission. The UK
   legal register (`00 §7`, UK01–UK13) is a design baseline, not certified advice, and no LLM ever
   edits a statutory rate.

## 3. Read-only audit of OpennJob's shared infrastructure

What exists today in `jnnseya-cpu/OpennJob` that JNN-R can reuse, and the gap to the v3 contract.
This is an inspection of the current working tree, not a production audit; Sprint-0 re-verifies
each item against the deployed environment before any build.

| Shared capability | What OpennJob has today | Gap for JNN-R (v3) |
|---|---|---|
| **Identity / auth** | `apps/api/src/auth.ts`: bcrypt hashes; **HS256 (symmetric) JWT**, issuer `opennjob`, audience `opennjob-api`, subject = user id. Refresh tokens + logout/revoke (`005_refresh_tokens`). `auth.guard.ts`: global access-token guard, `@Public`, `@EmployerRoute`, `@OperatorRoute` (a shared `OPENNJOB_OPERATOR_KEY`, **not an account**), rate limiting. | Need a **separate audience** for JNN and a shared issuer with **asymmetric signing + JWKS + rotation** (do not copy the HS256 secret to JNN). Need **real admin/staff accounts** (not a shared key) with **MFA**, and JNN role/membership derived server-side. See §6. |
| **Communications** | `apps/api/src/notifications.ts` (+ `notifications.controller.ts`, `Notifier`): in-app inbox, e-mail via Resend/SMTP or a sandbox file mailbox; preferences, deliveries, templates, brand. Event-driven via `EventBus`. | Promote to a **single product-scoped gateway** with outbox → queue → adapter → signed webhook → receipt, delivery states (ACCEPTED/DELIVERED/FAILED/BOUNCED/UNKNOWN/SUPPRESSED/READ), per-product sender/brand/templates, and SMS/WhatsApp/calendar adapters **only when a provider is authorised** (disabled, clearly labelled, until then). `R34`, contract `jnn_shared_comms_command.schema.json`. JNN messages never readable by OpennJob staff. |
| **AI provider gateway** | `packages/core/src/llm.ts`: `LlmPort`, `AnthropicLlm` (official SDK), `FakeLlm`; `usage.ts` `meteredLlm` + `UsageMeter` (ACU); server-side only, refusal fallback, no-AI deterministic fallbacks everywhere. New `packages/core/src/billing.ts` prices usage (OpennJob only). | Wrap as a **shared server-side gateway** keyed by `product_id` (`OPENNJOB`/`JNN_R`, never `VERYX`) and service principal, with per-product model allowlist, policy version, retrieval namespace, budget and **cost attribution to JNN's budget, never an ACU debit**. Reject VERYX and unapproved billing fields (the pack's `validate_jnn_assessment.py` already encodes this). `R47`, `§15.4`, contract `jnn_shared_ai_request.schema.json`. |
| **Persistence** | `packages/core/src/repository.ts` (interface + InMemory) and `apps/api/src/postgres.ts`; versioned SQL migrations in `db/migrations/` with checksums; field-level encryption (`crypto.ts`, `FieldCipher`); per-user scoping enforced and tested (`isolation.test.ts`). | JNN needs **separate logical schema, DB principals, migration ownership, retention and DSAR scope** — no shared job/application/candidate tables, no cross-product joins (`R48`, `§15.3`). JNN's multi-tenant, product-scoped entities are a new data model (`03 §6`, `§14`). |
| **Domain / routing / hosting** | `Dockerfile`, `docker-compose*.yml`, `deploy/` (Caddy + API + Postgres + backups on one VPS; Vercel; Cloud Run), static web export (`apps/web/out`). Push to the dev branch already redeploys the VPS. | JNN is a **separate runtime** under the same verified domain: recommended `…/workforce` (public) and `…/workforce/admin` (staff), or a workforce subdomain — **owner approves the real route/brand**; never register DNS or alter live routes without authority. Independent build/deploy/rollback; scoped cookies; OpennJob root/extension/PAYG routes unchanged (`§15.2`, `R46`, `R49`). |
| **Shared packages / observability** | `packages/core` (`@opennjob/core`, framework-free domain logic, imported by api/web/extension), `boundaries.test.ts` enforcing layering; `apps/api/src/logging.ts` JSON logger + `SafeExceptionFilter` (never logs bodies, PII or driver errors). | Reuse `@opennjob/core`-style **versioned common packages** and the logging/observability primitives, product-scoped (own queues/topics/alerts, PII-minimised logs), so one app's upgrade can't break the other (`R48`, `§15.3`). |
| **CI/CD** | `.github/workflows/ci.yml`: `test`, `docker`, `career-agent`, dependency audit, secret scan. | Independent JNN pipeline / scoped jobs, release flags, migrations and rollback; shared-service migrations must stay backward-compatible with independent consumer-contract tests (`R49`). |

## 4. The boundary (what is shared vs independent)

Shared **infrastructure** only; everything product-level is independent. This restates `§15.3`
against OpennJob's actual components.

- **Shared:** the registered domain + edge router/TLS/CDN; one signup/login/recovery + account
  issuer; the communications gateway (queues/adapters/receipts/templating engine); the AI-provider
  gateway (model registry, routing/retries/fallback, secret vault, cost-metering primitives); the
  managed DB/storage account and backup tooling; the build/hosting account and IaC patterns; the
  queue/telemetry service; and accessible shared utility packages.
- **Independent (per product):** UI shell, navigation, brand, legal/privacy notices; business
  logic and state machines; data (separate schemas/principals/retention/DSAR); identity
  *membership* and roles; agent workflows, prompts, retrieval namespaces and budgets; billing
  (OpennJob PAYG vs JNN internal budget); CI/CD, migrations, feature flags, deploy and rollback.
- **None shared by default:** business workflows, candidate/client data, and billing. The only
  cross-product data movement is (a) an explicit, candidate-authorised profile import with
  provenance, and (b) the optional external B2B placement handoff — both scoped and off/opt-in.
- **VERYX:** nothing shared, in either direction.

## 5. Gap/mapping matrix → Sprint-0 actions (verify & plan only)

Every Sprint-0 action is **inspect, design or stub** — no production change, all new capability
behind flags that default **OFF**, all unconnected providers/adapters clearly labelled **NOT
CONNECTED**.

| v3 item | Sprint-0 action |
|---|---|
| `R46` same-domain independent runtime | Verify the **actual** domain, edge router and deploy topology; design the `/workforce` + `/workforce/admin` namespace and a deployable JNN app manifest as an independent workspace in this repo. **Owner approves route/brand.** No DNS/route change. |
| `R47` shared AI gateway | Design the `product_id`-scoped gateway surface (`POST /internal/ai/runs`, …) over the existing `LlmPort`; prove the "no ACU debit for JNN / reject VERYX / reject extra billing fields" rules against `jnn_shared_ai_request.schema.json` and `validate_jnn_assessment.py`. **Shadow/sandbox provider only.** |
| `R48` shared infra, data isolation | Design JNN's separate schema/principals/retention and the isolation/cross-join-denied tests; confirm OpennJob's encryption and per-user scoping patterns carry over. No JNN migrations applied yet. |
| `R49` independent release/ops | Design the independent JNN pipeline, flags, migrations and rollback; define the backward-compatibility + consumer-contract test rule for any shared-service change. |
| `R50` employer handoff | Define `EmployerHandoffPort` / `RateApprovalPort` with a **native manual evidence workflow** as the default; the VERYX/B2B adapter stays off. Validate the optional contract with `validate_optional_bridge.py` / `workforce_bridge_openapi.json`. |
| `R51` distinct commercial control | Confirm, by design and test, that zero-credit / OpennJob billing outages cannot block any JNN flow; JNN cost lands only in its own budget. |
| `R52` product data & consent isolation | Design the common-account-only model with per-product roles/terms and the opt-in candidate import with provenance; no automatic import, no payroll permissions. |
| `R53` boundary release gate | Define the audit that proves no VERYX dependency and no cross-product code before any JNN release. |
| `R31`–`R45`, `R36`–`R42` | Recruitment product itself (ATS/CRM, application/assessment pipeline, agent network, UI). **Designed in Sprint-0, built in later sprints** per `03 §13` backlog, each against R-T01–R-T53. |

## 6. Separate user and admin accounts (owner request)

The owner's requirement — *user accounts and admin accounts must be separate* — matches the v3
identity model (`03 §14.1`–`§14.2 R32`, `00 §3`, `§8`) and applies to **both** products.

**Today:** OpennJob has candidate/user *accounts* (JWT, `users` table) but staff access is a
single shared `OPENNJOB_OPERATOR_KEY` bearer key — there is no admin *account*, no per-admin
identity, no MFA, no audit of who acted.

**Owner instruction (1 January 2027):** the existing OpennJob account (Mr Justin NSEYA) becomes a
**plain user account like any other**, with no special powers. A **separate admin account** is
created to manage **both** parts of the platform (OpennJob and JNN-R). So administration is a
distinct account in a distinct realm — never a flag on a user account, and never the person's own
user login.

**Target (proposed):**
- **Two realms, one issuer.** Candidate/user accounts and staff/admin accounts are separate
  principals with **distinct token audiences**. A verified account is never, by itself,
  authorisation; staff/admin rights come from server-side membership and role, never a
  self-reported claim. No crossover from candidate to reviewer/admin.
- **Admin/staff accounts** are invite/seed-only (never public registration), require **MFA** and
  verified identity, carry RBAC/ABAC roles (`00 §8`: recruiter, operations lead, client reviewer,
  independent reviewer, auditor, data protection lead, service principal, …), and are fully
  audited. They replace the shared operator key for privileged actions. A single platform admin
  account manages both OpennJob and JNN-R; product-specific staff roles sit beneath it.
- **The person's own user account carries no admin power.** Mr Justin NSEYA's OpennJob account is
  an ordinary user; to administer the platform he signs in to the separate admin account. Losing or
  sharing a user login never exposes admin control.
- **OpennJob now vs JNN.** OpennJob can gain a minimal admin-account realm (separate audience +
  sign-in, replacing the operator key for staff actions) without breaking the existing user API,
  extension, mobile or web clients. JNN requires the fuller staff RBAC + MFA from day one.

This is security-sensitive and has a genuine design fork (see §8): the recommended path is to
stand the shared issuer up **first** (OIDC Authorization Code + PKCE, asymmetric signing/JWKS) and
model both realms on it, rather than bolt a second password system onto OpennJob.

## 7. Proposed repository shape (for approval — not yet created)

Keep one repository, add an **independent JNN workspace** and versioned shared packages; OpennJob's
existing workspaces are untouched.

```
packages/
  core/                     @opennjob/core — existing, unchanged
  shared-identity/          (new, later) issuer/verify, audiences, JWKS — versioned
  shared-comms/             (new, later) gateway contracts + adapters — versioned
  shared-ai-gateway/        (new, later) product_id-scoped run contracts over LlmPort
apps/
  api/ web/ extension/      OpennJob — existing, unchanged
  jnn-api/ jnn-web/         (new, later) JNN-R runtime + portals — independent build/deploy
db/migrations/              OpennJob — unchanged
db/jnn-migrations/          (new, later) JNN's own migration lineage/principals
docs/JNN-R-SPRINT-0-PLAN.md this document
```

Nothing above is created in Sprint-0 beyond this plan; the layout is for the owner to approve.

## 8. Decisions the owner must make before any JNN code

1. **Domain & routes** — `/workforce` + `/workforce/admin` path, a `workforce.` subdomain, or
   other; confirm the real domain and who may change routing. (`§15.2`)
2. **Identity approach** — extract OpennJob's auth into a shared issuer, or adopt a sanctioned
   managed IdP, with a migration that keeps the existing HS256 user tokens valid during cut-over.
   Until chosen, JNN live sign-up stays **disabled (sandbox/mock, labelled)** rather than a second
   password system. (`§14.1`, `§14.2`)
3. **Admin-account separation for OpennJob now?** Whether to add the separate admin realm to
   OpennJob in this phase (replacing the operator key) or defer it to the shared-issuer work. (§6)
4. **AI providers & budget** — verify the actual provider(s), contracts, quotas and JNN's internal
   budget/cost-centre; confirm sandbox-first. (`§15.4`)
5. **Legal & funding sign-off** — recruitment legal owner validates the UK register scope
   (GB-first, NI disabled until verified) and the employer-handoff model; owner confirms funding
   and that JNN is marketed as neither HMRC-approved nor licensed. (`00 §7`, `§9`)
6. **Employer handoff** — confirm the native manual route is the default and the B2B adapter stays
   off until a client authorises it. (`§15.5`, `R50`)

## 9. Acceptance and honesty

- The pack's **53 acceptance cases (R-T01–R-T53)** are all `NOT_EXECUTED` at this point and must be
  run against a real JNN deployment; **synthetic validation is not implementation proof** (`00 §9`).
  The two Python validators check the AI-request and optional-bridge contracts against the supplied
  fixtures only.
- In keeping with OpennJob's rule 8 (be honest about what was verified): **nothing here is built or
  deployed.** All paths are "logical until verified" against the live environment. No live outcome,
  provider status or employer readiness is simulated as real.

## 9a. Progress — `packages/jnn-core` (contract layer built)

The decision-free part of step 4 below is now built as an independent, framework-free workspace,
`@jnn/core` (`packages/jnn-core/`), proven against the developer pack's own synthetic fixtures:

- The **shared AI gateway request envelope**, the **shared communications command** and the
  **role-specific composite assessment** contract, each validated strictly (unknown fields refused).
- The **deterministic assessment score** (`scoreAssessment`), in exact integer arithmetic; a result
  is checked against its own recomputed score, and there is no automatic hiring decision
  (`review_required` is always true).
- The **hard boundary rules**: `VERYX` is never a product id, and no gateway envelope may carry a
  field that would debit an applicant's credit.
- The **optional VERYX workforce bridge** event envelope, **off by default** (`BRIDGE_ENABLED =
  false`), with closed `data` schemas so no raw personal data can travel in an event.
- The **requisition blueprint** (four evidence sections, weights summing to 100) and the
  **deterministic assessment pipeline** (`buildAssessment`), which decides nothing about a person:
  `review_required` is always true, unknown evidence is never scored zero, and the recommendation is
  an advisory human-routing hint with a documented precedence.
- The **application lifecycle state machine** (`lifecycle.ts`), which guards the safety rules: no
  interview invitation without a human approval, no automated rejection or silent waitlist expiry,
  neutral withdrawal/closure from any live stage.
- An **advisory prohibited-criteria screen** (`fairness.ts`) that flags possible unlawful factors in
  criterion wording for human compliance review (R06/R-T03) — a lexical aid, not a decision.
- 53 vitest cases mirror the pack's positive fixtures and its negative cases and cover the domain
  logic above.

This is still **not implementation proof** (per §9): it is offline contract validation, not a live
deployment. The remaining items below (real domain, identity provider, comms/AI providers, legal
sign-off, the recruitment product itself) still need the owner decisions in §8 before more JNN code.

## 10. Recommended Sprint-0 sequence (once approved)

1. Verify the live environment: domain, edge router, deploy/rollback, provider gateways and terms,
   data separation, identity, communications, CI/CD (`00 §10`, `§14.1`).
2. Confirm the shared-infrastructure registry against reality and record ownership + DPAs.
3. Stand up scoped test identities and the shared-issuer/admin-realm design (§6).
4. Design JNN's independent data model, AI-gateway contracts and comms gateway; wire the supplied
   JSON schemas and validators into a JNN test harness.
5. Produce the feature-flag map (all OFF), the NOT-CONNECTED adapter inventory, and the R53 boundary
   audit checklist.
6. Return to the owner with the verified findings and a sprint-by-sprint build backlog (`03 §13`)
   for approval — **then** write JNN code.
