# Eiden Ads & Leads — project guide and handoff

## What this is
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
- `src/app/(app)/` overview, leads (+[id]), campaigns (+[id]), activities, team, analytics,
  integrations, settings. `src/app/api/` integrations/callback, webhooks/composio (signed, replay-safe),
  cron/tick (Bearer CRON_SECRET), leads/export (audited CSV), health.
- `worker/index.ts` BullMQ worker; exits with a clear message if Redis or DB is unreachable.
- Deploy: `Dockerfile` (web + worker targets), `docker-compose.yml` (migrate, web, worker, redis), README.md.

## Security model
bcrypt passwords; opaque session token in httpOnly cookie, SHA-256 stored; DB-backed login rate limit;
roles OWNER/ADMIN/MANAGER/AGENT/ANALYST/VIEWER (`src/lib/auth/rbac.ts`): agents see only their own
leads, VIEWER gets masked PII; CSP + security headers in next.config.ts; RLS enabled on all tables
(deny-all for Supabase anon/authenticated; app role bypasses). Never expose COMPOSIO_API_KEY to the client.

## Environment (.env in project root — never commit, never print secrets)
DATABASE_URL / DIRECT_URL → Supabase project **eiden-ads** (ref rmkadnxblurqljutsnal, eu-west-3,
pooler host aws-1-eu-west-3.pooler.supabase.com, user postgres.rmkadnxblurqljutsnal). Both use the session pooler, port 5432 (faster: prepared statements);
it allows ~15 connections, so don't run `npm run dev` next to prod + worker.
APP_URL=https://macbook-pro-m5-max.tail17d4b9.ts.net · REDIS_URL=redis://localhost:6379 ·
CRON_SECRET, COMPOSIO_API_KEY, COMPOSIO_WEBHOOK_SECRET set (SESSION_SECRET is no longer used). COMPOSIO_MODE removed (= live).
next.config.ts allows server actions from APP_URL's host; rebuild (`npm run prod`) after changing APP_URL.

## Status (2026-12-15)
DONE: full app; 58/58 Playwright E2E + 20/20 unit/integration tests pass (sandbox); prod build OK;
schema + RLS + migration ledger applied on eiden-ads; owner account created; localhost:3000/api/health =
{database:true, worker:true, composio:"live"}; Redis + worker running; Composio action check passed.
BLOCKED: public URL via Tailscale Funnel doesn't load. `tailscale funnel 3000` says live, but the
Tailscale app shows "Out of sync: unable to connect to the coordination server". Cloudflare WARP is
also running and likely conflicts.

## Next steps
1. Fix Tailscale sync (disconnect WARP, toggle Tailscale, `tailscale netcheck`), then
   `tailscale funnel --bg 3000` and confirm https://macbook-pro-m5-max.tail17d4b9.ts.net/api/health.
2. Connect real Meta Ads and Google Ads in Integrations; select accounts; check Sync history.
   Validate real payloads vs `live.ts` arg names (Meta lead retrieval needs leads_retrieval permission /
   app review; Google lead-form GAQL must be verified on a real account, 60-day retention).
3. Add Composio webhook → https://<public host>/api/webhooks/composio with COMPOSIO_WEBHOOK_SECRET.
4. Security cleanup: rotate the Supabase DB password (it was shared in chat) and update .env;
   delete PASTE-INTO-ENV.txt and the _to_delete/ folder; set a strong owner password.
5. Real production hosting (VPS + docker compose) instead of a laptop; disable Next's AGENTS.md
   generation if wanted (`agentRules: false`).
6. Unused leftovers: role `eiden_app` on eiden-ads (can be dropped); other Supabase project
   spqzyjwnmeprqffztiax belongs to another app — do NOT migrate into it.

## Conventions
Keep all provider calls inside src/lib/composio; keep every query workspace-scoped (leadScope);
add new UI strings to both en and fr in dict.ts; write migrations with drizzle-kit; run
typecheck + lint + tests before finishing. Design tokens in src/app/globals.css (paper/forest/brass).
