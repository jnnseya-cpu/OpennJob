# @jnn/api — JNN Workforce Solutions (JNN-R) recruitment API

A **standalone** NestJS product that runs on OpennJob's shared technical infrastructure but is
a separate business product (§15 of the JNN-R requirements): its own route namespace, data,
identity audience, budget, brand and release control. It is **not** a route inside the OpennJob
consumer API, **not** a VERYX module, and it never shares a job/application table with OpennJob.

> **Status: sandbox, flagged off.** `JNN_R_ENABLED` defaults to `false`. The identity realm is
> `sandbox` (a seeded in-memory shared issuer); live sign-up is disabled until a real shared
> OpennJob issuer, comms provider and AI gateway are verified and the owner decisions are made.
> Every provider is a NOT-CONNECTED port. There are **no simulated live outcomes** and the app
> refuses to start in the `live` realm. This is a tested contract + runtime, not a launched product.

## What is built (R01 — foundation)

- **Bootstrap & config** (`config.ts`, `server.ts`, `http.ts`, `main.ts`): `JNN_R_ENABLED`
  master switch, sandbox/live realm gating (live refused), scoped CORS, small JSON body limit,
  JSON request log that never records bodies/headers, safe exception filter, graceful shutdown.
- **Identity realm** (`identity.ts`, `identity.service.ts`, R31–R32): JNN mints its **own**
  product token — RS256, issuer `jnn-r`, audience `jnn-r-api`, published as a JWKS. It never
  stores passwords and never copies OpennJob's symmetric secret. A legacy HS256 / wrong-audience
  token is rejected (R-T24). Authorisation is derived **server-side** from the stored membership
  and session, never from a token claim. Candidate membership self-provisions idempotently on
  first authenticated application (R-T23); staff/client roles are invite-only; staff require
  **TOTP MFA** (`totp.ts`) before a usable session (R-T25). Sessions are revocable (R32).
- **RBAC + ABAC** (`rbac.ts`, `auth.guard.ts`, annex §8): eight roles, a capability matrix, a
  global guard, and tenant/ownership scoping. No role has payroll access.
- **Command envelope** (`envelope.ts`, §6): idempotency keys (replay → same receipt, conflicting
  body → 409) and optimistic concurrency (`expected_version` → 412). Consistent error envelope
  (`errors.ts`): 409/412/422/403/404/429/423.
- **Audit + transactional outbox** (`ledger.ts`, `types.ts`): opaque-id-only records; **no
  personal data** in logs, audit or events (CLAUDE.md rule 6).
- **Persistence seam** (`repository.ts`): `JnnRepository` interface + `InMemoryJnnRepository`.
  A PostgreSQL implementation (separate schema/principal from OpennJob, §15.3) follows later.

Later slices add CRM/requisitions (R02), the public job board and applications (R03), evidence
intake / Test Studio / marking (R04), the review/interview pipeline (R05), offers and the
manual employer handoff (R06/R07), shared comms (R34), privacy/DSAR and the acceptance matrix.

## Non-negotiables honoured

No candidate billing anywhere (R35/R-T27). No automated hiring decisions — every consequential
outcome is a human decision (later slices). Reuses `@jnn/core` for all cross-product contracts
(shared AI request, comms command, assessment scoring, lifecycle, fairness, the optional VERYX
bridge which stays OFF by default). British English; no marketing language.

## Commands

```bash
npm run typecheck -w @jnn/api        # tsc --noEmit
npm run build -w @jnn/api            # tsc -> dist (needs @jnn/core built first)
npx vitest run apps/jnn-api          # unit + supertest against createApp()
```
