# Deploying JNN-R (JNN Workforce Solutions) as a sandbox demo

JNN-R is a **separate product** that lives in this repository alongside OpennJob. It is not part
of the OpennJob site that `opennjob.com` serves today. This page explains how to run it as a
**sandbox demo** you can test, without touching the live OpennJob deployment.

## What this is — and what it is not

- **Sandbox realm only.** JNN-R ships flagged off and refuses to start in a live realm
  (`JNN_R_REALM=live`) because there is no verified shared identity issuer, comms provider or
  submission route yet. Every token and page is labelled "Sandbox — not a live product".
- **In-memory.** The demo does not use Postgres. Data lives in memory and a restart clears it.
  The demo seed re-creates fictional roles and a demo candidate on every start.
- **Fictional data only.** Roles, the employer and the candidate account are made up
  (`example.org`). No real employer, candidate, CV or provider is involved.
- It is a **tested build, not a launched service.** Do not advertise real vacancies through it or
  invite real candidates until the items in `GO-LIVE.md` and the live-realm work are done.

## Run it (opt-in, isolated from the live site)

This stack is deliberately separate from `docker-compose.prod.yml`, so a problem here can never
affect the running OpennJob site.

```bash
# from the repository root, on the server (which has Docker)
docker compose -f deploy/docker-compose.jnn.yml up -d --build
```

That starts two containers:

- `jnn-api` — the JNN-R API (sandbox, demo seed on), internal only.
- `jnn-web` — Caddy serving the candidate UI and proxying `/jnn-api/*` to `jnn-api`, on
  `127.0.0.1:${JNN_WEB_PORT:-8095}` (override `JNN_WEB_PORT` / `JNN_WEB_BIND` if you like).

### Put it on a host/subdomain

Your server already runs a web server that holds ports 80/443 and the certificates. Point a host
or subdomain for JNN-R (for example `jobs.example.com`) at `127.0.0.1:8095`. With nginx:

```nginx
server {
  server_name jobs.example.com;            # add TLS as you do for your other sites
  location / { proxy_pass http://127.0.0.1:8095; proxy_set_header Host $host;
               proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
               proxy_set_header X-Forwarded-Proto $scheme; }
}
```

(or a Caddy `reverse_proxy 127.0.0.1:8095`). The UI calls the API at `/jnn-api/...` on the same
origin, so no CORS is needed. `JNN_R_TRUST_PROXY` defaults to 2 (your web server + this stack's
Caddy) so the API rate limit still sees the real client.

## Try it

- **Public search** (no account): open the site — the faceted job search shows five fictional
  roles (energy, health, finance, technology, logistics) across on-site/hybrid/remote. Filter by
  work arrangement, contract, sector, a coarse area + radius (e.g. `GB-leeds`, 30 miles) and a pay
  band. Undisclosed pay is never shown as a match.
- **Candidate account**: "Sign in" →
  - e-mail `demo-candidate@example.org`
  - password `jnn-sandbox-demo`
  - employer/tenant id `ten_demo`

  Then save a job from a search card, save a search, create an e-mail/SMS alert on it, and
  unsubscribe. (Alerts are not actually sent — comms are NOT-CONNECTED in the sandbox.)

## What is NOT wired (by design) and what each needs

| Area | Status | To make real |
|---|---|---|
| Identity / sign-in | Sandbox seeded account | A verified shared identity issuer + `JNN_R_REALM=live` support (currently refused at start-up) |
| Persistence | In-memory, resets on restart | A Postgres repository + migrations for JNN-R |
| Job data | Demo seed | The staff flow (requisition → approvals → work arrangement → pay publication → publish) |
| Alerts / e-mail / SMS | NOT-CONNECTED | A comms provider wired to the JNN-R comms port |
| Employer submission | Manual handoff only | A certified, supervised submission route |

## Updating / stopping

```bash
docker compose -f deploy/docker-compose.jnn.yml up -d --build   # pull changes, rebuild, restart
docker compose -f deploy/docker-compose.jnn.yml down            # stop and remove
```

> Note: the Docker images in this folder were authored but **not built in CI or in the
> development sandbox** (no Docker daemon there). Build them once on the server and check
> `docker compose -f deploy/docker-compose.jnn.yml logs jnn-api` shows `"msg":"started"` and
> `"msg":"demo seeded"`.
