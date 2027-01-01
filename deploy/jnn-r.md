# JNN-R (JNN Workforce Solutions) on the production server

JNN-R is a **separate product** that lives in this repository alongside OpennJob. It is now part
of the production stack (`docker-compose.prod.yml`): one deploy serves it at **`/jobs`** on the same
site that runs OpennJob, and your auto-update picks it up like any other change.

## What this is — and what it is not

- **Sandbox realm only.** JNN-R ships flagged off and refuses to start in a live realm
  (`JNN_R_REALM=live`) because there is no verified shared identity issuer, comms provider or
  submission route yet. Every token and page is labelled "Sandbox — not a live product".
- **In-memory.** It does not use Postgres. Data lives in memory and a restart clears it; the demo
  seed re-creates fictional roles and a demo candidate on every start.
- **Fictional data only** (`example.org`). No real employer, candidate, CV or provider is involved.
- It is a **tested build, not a launched service.** Do not advertise real vacancies through it or
  invite real candidates until the live-realm work below is done.
- **It cannot affect the OpennJob site's data or uptime.** `jnn-api` is an independent container with
  no database; the OpennJob API, database and web app do not depend on it. If `jnn-api` is down, the
  OpennJob site is unaffected and `/jobs` simply returns an error until it is back.

## How it is wired

- `jnn-api` — a service in `docker-compose.prod.yml` built from `deploy/jnn.Dockerfile`
  (`JNN_R_ENABLED=true`, `JNN_R_REALM=sandbox`, `JNN_R_DEMO=true`). Internal only, network alias
  `jnn-api`.
- The **web container** (`deploy/web.Dockerfile`) now also copies the static candidate UI
  (`apps/jnn-web/public`) to `/srv/jobs` and writes its `jnn-config.json` with `apiBase=/jnn-api`.
- **Caddy** (`deploy/Caddyfile`) serves `/jobs` from those static files and proxies `/jnn-api/*` to
  the `jnn-api` container — same origin, so no CORS and no extra DNS/subdomain.

So after deploy:

- `https://<your-domain>/` — the OpennJob site (unchanged).
- `https://<your-domain>/jobs` — the JNN-R candidate site (public search + sign-in).

## Deploy

Nothing extra to run: merge to the branch your server tracks and auto-update applies it (it rebuilds
all services, checks the OpennJob health endpoint, and rolls the whole deploy back if that fails).
To apply by hand:

```bash
cd /opt/opennjob && git pull
./oj up -d --build --remove-orphans      # ./oj is your wrapper around docker compose + .env.production
```

> First deploy: because the JNN-R images were **not built in CI** (see the note at the end), watch
> the first build. If `jnn-api` fails to build, auto-update treats the whole update as failed and
> rolls back to the previous commit — the OpennJob site keeps running, but updates stay blocked until
> it builds. Check `./oj logs jnn-api` shows `"msg":"started"` and `"msg":"demo seeded"`.

## Try it

- **Public search** (no account): open `/jobs` — the faceted search shows five fictional roles
  (energy, health, finance, technology, logistics). Filter by work arrangement, contract, sector, a
  coarse area + radius (e.g. `GB-leeds`, 30 miles) and a pay band.
- **Candidate account**: `/jobs/account.html` →
  - e-mail `demo-candidate@example.org`
  - password `jnn-sandbox-demo`
  - employer/tenant id `ten_demo`

  Then save a job from a search card, save a search, create an alert, and unsubscribe. (Alerts are
  not actually sent — comms are NOT-CONNECTED in the sandbox.)

## What is NOT wired (by design) and what each needs

| Area | Status | To make real |
|---|---|---|
| Identity / sign-in | Sandbox seeded account | A verified shared identity issuer + live-realm support (currently refused at start-up) |
| Persistence | In-memory, resets on restart | A Postgres repository + migrations for JNN-R |
| Job data | Demo seed | The staff flow (requisition → approvals → work arrangement → pay publication → publish) |
| Alerts / e-mail / SMS | NOT-CONNECTED | A comms provider wired to the JNN-R comms port |
| Employer submission | Manual handoff only | A certified, supervised submission route |

## Turning it off

Remove the `jnn-api` service from `docker-compose.prod.yml` and the `/jnn-api` block + the
`/srv/jobs` copy from the web image, then redeploy; or leave it — it serves only the fictional
sandbox and touches nothing else.

> Note: the JNN-R images were authored but **not built in CI or in the development sandbox** (no
> Docker daemon there). `docker-compose.prod.yml` validates with `docker compose config`, and the
> built `jnn-api` entry was run directly with the demo env (health, search and sign-in verified).
