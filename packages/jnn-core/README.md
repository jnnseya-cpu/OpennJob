# @jnn/core

Shared-infrastructure contracts and boundary rules for **JNN-R**, JNN Workforce Solutions' own
standalone recruitment platform. JNN-R reuses OpennJob's infrastructure (identity, communications,
the AI gateway, persistence, hosting) but is a separate product. See
[`docs/JNN-R-SPRINT-0-PLAN.md`](../../docs/JNN-R-SPRINT-0-PLAN.md) for the wider plan and the owner
decisions that still gate the rest of the build.

This package holds only the parts that can be built and _proven_ without any of those outstanding
decisions (a real domain, an identity provider, comms/AI providers, legal sign-off):

- **The data contracts that cross the shared gateways** — the AI provider request envelope
  (`ai-request.ts`), the communications command (`comms-command.ts`), and the role-specific
  composite assessment result (`assessment.ts`). Each is validated strictly: unknown fields are
  rejected, because a surprise field is how raw personal data or a forbidden instruction would slip
  in.
- **The deterministic assessment score** (`scoreAssessment`) — `sum(weight · band / 4)` over
  assessed criteria, in exact integer arithmetic. An assessment result is validated against its own
  recomputed score, so a mismatched summary is rejected. There is no automatic hiring decision in
  the contract; `review_required` is always true.
- **The hard boundary rules** (`products.ts`) — `VERYX` is never a product id here, and no
  gateway envelope may carry a field that would debit an applicant's credit (JNN is free to
  candidates and never invokes pay-as-you-go billing).

- **The optional VERYX workforce bridge** (`bridge.ts`) — the external employer-handoff event
  envelope. This is the one place VERYX appears, as the external counterparty, not as a product of
  JNN-R. It is **off by default** (`BRIDGE_ENABLED = false`, `assertBridgeEnabled` gates any
  processing); its `data` schemas are closed, so no raw CV, passport, NI, bank, medical or tax
  detail can travel in an event.
- **The requisition blueprint and the deterministic assessment pipeline** (`blueprint.ts`,
  `pipeline.ts`) — a locked blueprint of the four evidence sections (CV, full application,
  competency, behaviour) with weights summing to 100, and `buildAssessment`, which turns a mark per
  criterion into a valid, self-checked assessment result. It is pure domain logic: no provider, no
  model call, no storage. It decides nothing about a person — `review_required` is always true,
  there is no admit/reject value anywhere, unknown evidence is never scored zero, and the
  recommendation is only an advisory routing hint for a human reviewer.
- **The application lifecycle state machine** (`lifecycle.ts`) — the DRAFT→…→ASSIGNMENT_ACTIVE
  stages as a guarded graph. The guards are the safety rules: an interview is never scheduled except
  from an explicit `HUMAN_INTERVIEW_APPROVED`, an adverse outcome (non-progression, employer block)
  needs a recorded human decision so there is no automated rejection or silent waitlist expiry, and
  a candidate may withdraw or a posting close from any live stage with neutral handling.
- **An advisory prohibited-criteria screen** (`fairness.ts`) — `flagProhibitedCriteria` flags
  criterion wording that looks like an unlawful factor (age, nationality/race, gender, religion,
  appearance, disability/health, family status, postcode or school prestige, salary history,
  employment gap, personal-similarity "culture fit"). It is a lexical aid to human compliance
  review, not a compliance decision: it over-flags on purpose, removes nothing, and rejects no one.

## What this package is not

It does not evaluate real candidates, reach any live service, or make a hiring decision. The
validators accept the synthetic example fixtures shipped with the JNN developer pack and reject the
same things the pack's own negative tests reject; real source validation, authorisation, delivery
and identity security need production integration tests that are out of this package's scope.

## Layout

```
src/
  validate.ts        tiny dependency-free validation helpers
  products.ts        PRODUCT_IDS (no VERYX) + the never-debit-an-applicant guard
  ai-request.ts      shared AI provider gateway request envelope
  comms-command.ts   shared communications gateway command
  assessment.ts      assessment result contract + deterministic scoring
  bridge.ts          optional VERYX workforce bridge event envelope (off by default)
  blueprint.ts       locked four-section requisition blueprint + validation
  pipeline.ts        deterministic assessment builder + advisory recommendation
  lifecycle.ts       application stage machine (guards the safety rules)
  fairness.ts        advisory prohibited-criteria screen (aids human review)
  index.ts           public surface
test/
  fixtures/          the JNN developer pack's synthetic examples
  *.test.ts          positive + negative checks mirroring the pack's validators
```

Framework-free. Imports nothing from the OpennJob apps or from `@opennjob/core`.

```bash
npm run typecheck -w @jnn/core
npx vitest run packages/jnn-core
```
