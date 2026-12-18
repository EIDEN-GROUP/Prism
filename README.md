# Prism by Eiden

See which ads bring paying customers, and follow up with every lead. Meta Ads and Google Ads data, lead capture, a sales CRM and reporting in one Next.js app. Composio handles account connections and provider actions; this app owns the business logic, the database and the UI (see the engineering blueprint).

## Stack

- **Next.js 16** (App Router, server actions) + React 19 + TypeScript, Tailwind CSS 4, Radix primitives, Framer Motion, Recharts
- **PostgreSQL** (Supabase project `eiden-ads`) via **Drizzle ORM**; SQL migrations in `drizzle/`
- **BullMQ + Redis** sync worker (`worker/index.ts`) with scheduler, retries, per-account locks and a nightly retention sweep
- **Composio** (`@composio/core`) behind a single adapter (`src/lib/composio/`)
- English / French interface

## Quick start (local)

```bash
cp .env.example .env              # fill DATABASE_URL, DIRECT_URL, COMPOSIO_API_KEY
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

Google lead-form submissions are read via GAQL and must be validated on a real account (60-day retention).

### Reading Meta leads

Campaigns and spend work with Composio's shared Meta app, but leads don't: that app never asks for `leads_retrieval`. Integrations shows a warning until this is done:

1. On developers.facebook.com create a Business app, signed in as the person who manages the Pages, and add Facebook Login for Business and the Marketing API. With only people who have a role on the app connecting it, Standard Access is enough: no app review and no business verification.
2. In Composio → Auth configs → Create → Meta Ads → OAuth2 → **Use your own developer credentials**: enter the app ID and secret. Copy the redirect URI shown there into the Meta app's valid OAuth redirect URIs; both must match exactly.
3. Set these scopes: `ads_read,ads_management,business_management,leads_retrieval,pages_show_list,pages_read_engagement,pages_manage_ads`.
4. In Prism: Integrations → ⋯ → Reconnect. Prism prefers your own auth config over Composio's shared one; set `COMPOSIO_META_AUTH_CONFIG_ID` only to force a particular one.
5. On Meta's screens select the businesses, ad accounts and Pages. If leads still don't come, check that the person has lead access in Meta Business Suite → Leads Access Manager.

### Leads without a Meta app

Integrations → Automatic lead import gives you a script for a Google Sheet that Meta fills ("Automate lead delivery" in the form settings). The sheet sends new rows to `POST /api/leads/inbound` every 5 minutes with its own key. The key can only add leads; Prism stores its hash. "New script" replaces it, "Disconnect" ends it.

By hand, Leads → Import reads the CSV files Meta lets you download. Leads keep their Meta id, so a later sync doesn't add them again.

Meta only hands out leads from the last 90 days.

## Production

**Vercel + Supabase (live at https://prism.eiden-group.com).** A push to `main` deploys. Vercel can't run `worker/`, so Supabase Cron calls `/api/cron/tick` every two minutes instead: it plans the syncs, sends the alerts and runs waiting jobs. Once a night it also erases expired contacts.

1. In Vercel set `DATABASE_URL`, `APP_URL` (the public address), `CRON_SECRET`, `COMPOSIO_API_KEY` and `COMPOSIO_WEBHOOK_SECRET`. Leave `REDIS_URL` unset.
2. Apply new migrations with `npm run db:migrate` before deploying code that needs them.
3. Run `npm run cron:install -- https://prism.eiden-group.com`. Run it again whenever `CRON_SECRET` changes.

`vercel.json` keeps the app in Paris, next to the database.

**Your own server.** Runs the worker and Redis:

```bash
cp .env.example .env.production   # fill values
docker compose --env-file .env.production up -d --build   # migrate → web + worker + redis
```

The web port is bound to 127.0.0.1: put one HTTPS reverse proxy (Caddy, nginx) in front.

Health check: `GET /api/health`. `worker` is true when the worker or the schedule is running.

## Brand

Open `docs/brand/Prism Brand Book & Design System.html` in a browser. Logos, icons and tokens are in `docs/brand/kit`. `npm run brand:kit` rebuilds all of it from the app's own logo geometry, stylesheet and fonts.

## What's in it

| Area | Where |
| --- | --- |
| Overview: KPIs vs previous period, spend→won flow, trend, platform split, SLA queue, sync health | `src/app/(app)/overview` |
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
