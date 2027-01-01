# @jnn/web — candidate job search

A small, static candidate-facing web UI for JNN Workforce Solutions: faceted job search
over the **public v2 discovery API** (`/public/v2/jobs/search`, `/public/v2/job-facets`),
which need no account. Searching is free for work seekers; JNN never charges a candidate.

It is deliberately framework-free — `public/index.html`, `public/styles.css`,
`public/app.js` — so it can be served from any static host, or from the same origin as the
JNN-R API behind a reverse proxy. There is no build step.

## What it does

- Filters roles by **work arrangement** (on-site / hybrid / remote), **contract**
  (permanent / temporary / fixed-term / temp-to-perm), **sector**, **coarse location +
  radius**, and **pay** (annual salary or gross wage, with a min/max band).
- Shows **live facet counts** next to each option, recomputed from the board.
- A radius is for browsing only; the copy says so, and the API treats it the same way —
  it never decides who may apply.
- Only roles that publish pay are matched on pay; an undisclosed-pay query is refused by
  the API and the UI surfaces that, rather than showing a silent match.
- Light and dark themes (the choice is the only thing kept in `localStorage`); nothing
  personal is sent or stored. All page-derived text is written with `textContent`.

## Configuration

The API base comes from `public/jnn-config.json`:

```json
{ "apiBase": "" }
```

An empty string means "same origin" (the safest deployment — the page and the API share a
host). Set it to an absolute `https://…` origin only when the API lives elsewhere and CORS
is configured for this site.

## Running it locally

`npm run serve -w @jnn/web` boots a tiny server that serves the static files **and** answers
the public v2 endpoints by calling the real built `DiscoveryService` over an in-memory
repository seeded with fictional roles. Build the API first so `apps/jnn-api/dist` exists:

```bash
npm run build -w @jnn/core && npm run build -w @jnn/api
npm run serve -w @jnn/web         # http://127.0.0.1:4311
```

## Tests

`apps/jnn-web/test/e2e/search.spec.ts` drives the built UI against that same seeded engine
with Playwright (`npm run test:e2e` builds everything first). It covers the initial board,
live facet counts, contract + radius filtering with distance, remote-by-territory, and the
undisclosed-pay refusal.

This is a tested build, not a launched service. It has never run against a real employer or
candidate.
