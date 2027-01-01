# @jnn/web — candidate job search

A small, static candidate-facing web UI for JNN Workforce Solutions: faceted job search
over the **public v2 discovery API** (`/public/v2/jobs/search`, `/public/v2/job-facets`),
which need no account. Searching is free for work seekers; JNN never charges a candidate.

It is deliberately framework-free — `public/index.html` (search), `public/account.html`
(the signed-in candidate area), shared `public/lib.js`, `public/app.js`, `public/account.js`
and `public/styles.css` — so it can be served from any static host, or from the same origin
as the JNN-R API behind a reverse proxy. There is no build step.

**Serve it as a static site, not behind the API's CSP.** The JNN-R API sets a strict
JSON-API `Content-Security-Policy` (`default-src 'none'`). Serve these files from a static
host or a reverse proxy (e.g. Caddy/Nginx) that applies its own policy — not by handing them
straight through the API process, whose CSP would block the page's own stylesheet and scripts.

## What it does

### Public search (no account)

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

### Signed-in candidate area (`account.html`)

- **Sandbox sign-in** (R31–R32): authenticate a shared account, then bind a candidate
  membership in the chosen tenant. The password is sent once and never stored; only a session
  token is kept in `sessionStorage` (it goes when the tab closes). There is no billing anywhere
  in this flow — JNN never charges a candidate.
- **Saved jobs** — save from a search card, list and remove.
- **Saved searches** — save the current filters (coarse location only; a full postcode is
  refused by the API), list them.
- **Job alerts** — create an alert on a saved search (e-mail or SMS; instant / daily / weekly /
  paused), list them, and **unsubscribe** with the one-use public token.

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

Two Playwright suites drive the built UI (`npm run test:e2e` builds everything first):

- `search.spec.ts` against the public seed server (`seed-server.mjs`) — initial board, live
  facet counts, contract + radius filtering with distance, remote-by-territory, and the
  undisclosed-pay refusal.
- `account.spec.ts` against the **real built Nest app** (`account-server.mjs`, served
  same-origin) — sign in, save a job from search and see it on the account page, save a search,
  create an alert and unsubscribe, and a refused sign-in. `npm run serve:account -w @jnn/web`
  boots that same server for a manual look.

This is a tested build, not a launched service. It has never run against a real employer or
candidate.
