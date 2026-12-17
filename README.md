# Eiden Ads & Leads

Advertising intelligence and lead operations for Eiden: Meta Ads and Google Ads data, lead capture, a sales CRM and reporting in one Next.js app. Composio handles account connections and provider actions; this app owns the business logic, the database and the UI (see the engineering blueprint).

## Stack

- **Next.js 16** (App Router, server actions) + React 19 + TypeScript, Tailwind CSS 4, Radix primitives, Framer Motion, Recharts
- **PostgreSQL** (Supabase project `eiden-ads`) via **Drizzle ORM**; SQL migrations in `drizzle/`
- **BullMQ + Redis** sync worker (`worker/index.ts`) with scheduler, retries, per-account locks and a nightly retention sweep
- **Composio** (`@composio/core`) behind a single adapter (`src/lib/composio/`)
- English / French interface

## Quick start (local)

```bash
cp .env.example .env.local        # fill DATABASE_URL, DIRECT_URL, COMPOSIO_API_KEY
npm install
npm run db:migrate                # applies drizzle/*.sql (uses DIRECT_URL)
npm run dev                       # http://localhost:3000 → /setup creates the owner account
npm run worker                    # separate terminal, needs REDIS_URL
```

No Composio key yet? Set `COMPOSIO_MODE=sandbox` to get realistic simulated Meta/Google data through the exact same sync engine. `npm run db:seed` (sandbox only, empty DB) creates a demo workspace with a 7-person team and 90 days of activity. Demo logins: `owner@eiden.ma`, `manager@eiden.ma`, `salma@eiden.ma` (agent), `analyst@eiden.ma`, password `Eiden2026!demo`.

## Going live with Composio

1. Put `COMPOSIO_API_KEY` in the server environment (never in the browser).
2. Run the capability check (blueprint phase 0): `npm run composio:inspect` → `docs/capability-matrix.json`. Adjust argument names in `src/lib/composio/actions.ts` / `live.ts` if a toolkit version changed.
3. In Composio, create a webhook subscription pointing to `https://<your-domain>/api/webhooks/composio` and set `COMPOSIO_WEBHOOK_SECRET`.
4. Set `APP_URL` to the public URL (used for the OAuth callback).
5. In the app: Integrations → Connect Meta Ads / Google Ads → choose accounts → initial import runs.

Meta lead retrieval needs `leads_retrieval` and page permissions approved for the app; Google lead-form submissions are read via GAQL and must be validated on a real account (60-day retention). Both are release gates in the blueprint.

## Production

```bash
cp .env.example .env.production   # fill values
docker compose --env-file .env.production up -d --build   # migrate → web + worker + redis
```

- The web port is bound to 127.0.0.1: put one HTTPS reverse proxy (Caddy, nginx, Tailscale) in front.
- Health: `GET /api/health` (database + worker heartbeat).
- No worker available (e.g. serverless)? Call `GET /api/cron/tick` every few minutes with `Authorization: Bearer $CRON_SECRET` (`?retention=1` once a day).

## What's in it

| Area | Where |
| --- | --- |
| Overview: KPIs vs previous period, spend→won flow, trend, platform split, SLA queue, sync health | `src/app/(app)/page.tsx` |
| Leads: search, 10 system views + saved views, filters, bulk assign/status, CSV export (audited, formula-safe), mobile list | `src/app/(app)/leads` |
| Lead profile: pipeline stepper, call logging, notes, follow-ups, won/lost, merge (non-destructive), tags, custom fields, attribution, raw form answers | `src/components/app/lead-profile.tsx` |
| Campaigns + drill-down, Calls & tasks, Team performance, Analytics (funnel, cohorts, definitions) | `src/app/(app)/*` |
| Integrations: Connect Links, callback state verification, account selection, sync now/pause, reconnect, disconnect, live job history | `src/app/(app)/integrations`, `src/server/integration-actions.ts` |
| Settings: workspace, routing & SLA, members/roles/teams, custom fields, retention, audit log, password | `src/app/(app)/settings` |
| Sync engine: discovery, structure, windowed metric backfill with checkpoints, incremental leads with overlap cursor, idempotent upserts, error classes, reauth alerts | `src/lib/sync/engine.ts` |
| Lead intake: provider-ID idempotency (race-safe), phone/email duplicate flagging, round-robin, canonical field mapping | `src/lib/leads/core.ts` |

**Security:** hashed session tokens in httpOnly cookies, bcrypt passwords, DB-backed login rate limiting, tenant scoping on every query, 6 roles (agents see only their leads, read-only users get masked PII), CSP and security headers, signed + replay-protected webhooks, no provider tokens stored.

## Tests

```bash
npm test          # unit + DB-backed tests (needs a disposable, migrated, local DATABASE_URL)
npm run typecheck && npm run lint
```
