# Prism by Eiden — project guide and handoff

## What this is
Prism (formerly Eiden Ads & Leads). Public landing page at `/`, the app from `/overview` on.
Advertising intelligence + lead CRM for EIDEN (Agadir; Eiden Academy trainings + MICE spaces).
Pulls Meta Ads (Facebook/Instagram) and Google Ads data via **Composio**, captures leads, and gives
sales a CRM (calls, follow-ups, assignment, pipeline) plus dashboards. Built from two specs:
`~/Downloads/advertising_leads_solution_simple.html` and
`~/Downloads/advertising_intelligence_composio_engineering_report.html` (the blueprint).
Rule from the blueprint: Composio connects and executes; our backend owns logic; Postgres owns data.
No direct Meta/Google SDK clients; all provider calls go through `src/lib/composio/` only.

## Stack
Next.js 16 (App Router, server actions, `src/proxy.ts` instead of middleware), React 19, TypeScript,
Tailwind 4, Radix, Framer Motion, Recharts, **Drizzle ORM** + postgres-js (Prisma was dropped: its
engine binaries couldn't be downloaded), BullMQ + Redis worker, `@composio/core`, Vitest. EN/FR i18n
(custom dictionary `src/lib/i18n/dict.ts`, cookie `ea_locale`).

## Commands
- `npm run dev` / `npm run prod` (build + start on :3000) / `npm run worker` (needs Redis)
- `npm run db:migrate` (drizzle/*.sql; uses DIRECT_URL) · `npm run db:generate` (new migration)
- `npm run db:inspect` (read-only list of tables) · `npm run db:find-host -- --write` (finds working Supabase host)
- `npm run composio:inspect` (writes docs/capability-matrix.json; checks action schemas only, never runs them)
- `npm run db:seed` (sandbox only, empty DB: demo workspace, password Eiden2026!demo)
- `npm run cron:install -- https://<site>` (Supabase Cron for hosts without a worker) · `npm run brand:kit` (logos, icons, tokens, brand book)
- `npm test`, `npm run typecheck`, `npm run lint`
Scripts load `.env` then `.env.local` via `node --env-file-if-exists`.

## Key files
- `src/lib/db/schema.ts` 26 tables (workspaces, users, memberships, teams, sessions, rate_limits,
  integration_connections, ad_accounts, campaigns, ad_groups, ads, lead_forms, campaign_metric_daily,
  sync_jobs, sync_cursors, webhook_events, leads, lead_answers, calls, tasks, notes, activities,
  audit_logs, notifications, saved_views, custom_fields). Every row is workspace-scoped.
- `src/lib/db/url.ts` tolerant connection-string parser (passwords with ? # @ / work unencoded).
- `src/lib/composio/` `actions.ts` (action slugs + GAQL), `live.ts` (real Composio), `sandbox.ts`
  (deterministic fake Meta/Google data), `index.ts` (picks mode: live when COMPOSIO_API_KEY set
  unless COMPOSIO_MODE=sandbox).
- `src/lib/sync/engine.ts` discover/structure/metrics(30-day windows + cursors)/leads(cursor, 1h overlap),
  error classes, reauth alerts, `schedulerTick` (SLA + overdue alerts), `retentionSweep`.
  `bull.ts` queue + worker heartbeat; `enqueue.ts` runs jobs inline when no worker is alive.
- `src/lib/leads/core.ts` idempotent `ingestLead` (provider-ID unique, race-safe; phone/email match →
  new lead tagged possible-duplicate), round-robin, canonical field mapping, funnel timestamps.
- `src/server/*-actions.ts` server actions (leads, integrations, settings, auth); `queries.ts` analytics;
  `lead-filters.ts` views/filters.
- `src/app/(marketing)/` landing page · `src/components/landing/`, `src/components/brand/` (logo geometry: single source)
- `src/lib/leads/import.ts` + `csv.ts` lead import, shared by the file import and `/api/leads/inbound` (Google Sheet, key per workspace).
- `src/app/api/pulse` + `live-updates.tsx`: open pages ask every 8 s whether anything changed and refresh only then.
- `src/proxy.ts` login gate + per-request CSP nonce. `src/lib/sync/status.ts` is-anything-syncing check.
- `src/app/(app)/` overview, leads (+[id]), campaigns (+[id]), activities, team, analytics,
  integrations, settings. `src/app/api/` integrations/callback, webhooks/composio (signed, replay-safe),
  cron/tick (Bearer CRON_SECRET), leads/export (audited CSV), health.
- `worker/index.ts` BullMQ worker; exits with a clear message if Redis or DB is unreachable.
- Deploy: `Dockerfile` (web + worker targets), `docker-compose.yml` (migrate, web, worker, redis), README.md.

## Security model
bcrypt passwords; opaque session token in httpOnly cookie, SHA-256 stored; DB-backed login rate limit;
roles OWNER/ADMIN/MANAGER/AGENT/ANALYST/VIEWER (`src/lib/auth/rbac.ts`): agents see only their own
leads, VIEWER gets masked PII; CSP in src/proxy.ts, other security headers in next.config.ts; RLS enabled on all tables
(deny-all for Supabase anon/authenticated; app role bypasses). Never expose COMPOSIO_API_KEY to the client.

## Environment (.env in project root — never commit, never print secrets)
DATABASE_URL / DIRECT_URL → Supabase project **eiden-ads** (eu-west-3, session pooler, port 5432; about 15
connections, so don't run `npm run dev` next to prod + worker; on Vercel the app switches to port 6543, which shares them). APP_URL = public address. CRON_SECRET,
COMPOSIO_API_KEY, COMPOSIO_WEBHOOK_SECRET. REDIS_URL only where the worker runs. The same names are set in
Vercel (team eiden-group, project prism). Other Supabase projects belong to other apps: never migrate into them.

## Status (2026-12-18)
Live on Vercel at https://prism.eiden-group.com, repo EIDEN-GROUP/Prism, CI on GitHub Actions.
Meta is connected through Composio's shared app: campaigns and spend match Meta, leads are blocked (README "Reading Meta leads").
Leads come in by file or Google Sheet; `src/lib/leads/verified.ts` decides which get the "Unverified" mark. Google Ads is untested.

## Next steps
1. Vercel: APP_URL must be https://prism.eiden-group.com and CRON_SECRET the value in .env, then cron:install.
2. Connect real Meta and Google accounts; check Sync history. Validate payloads vs `live.ts` (Meta leads need
   leads_retrieval; Google lead-form GAQL keeps 60 days).
3. Composio webhook → https://prism.eiden-group.com/api/webhooks/composio with COMPOSIO_WEBHOOK_SECRET.
4. Rotate the Supabase DB password (it was shared in chat); delete `_to_delete/`.

## Conventions
Keep all provider calls inside src/lib/composio; keep every query workspace-scoped (leadScope);
add new UI strings to both en and fr in dict.ts; write migrations with drizzle-kit; run
typecheck + lint + tests before finishing. Design tokens in src/app/globals.css (azure/lime/paper/ink); light theme only.
