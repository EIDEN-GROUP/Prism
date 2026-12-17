import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { after } from "next/server";
import { db } from "@/lib/db";
import { adAccounts, integrationConnections, webhookEvents } from "@/lib/db/schema";
import { env } from "@/lib/env";
import { createSyncJob } from "@/lib/sync/engine";
import { dispatch } from "@/lib/sync/enqueue";
import { notifyRoles } from "@/lib/leads/core";

export const dynamic = "force-dynamic";
const MAX_BODY = 512 * 1024;
const TOLERANCE_SEC = 300;

/** Standard-webhooks verification: HMAC-SHA256(`${id}.${timestamp}.${body}`), header `v1,<base64>`. */
function verify(secret: string, id: string, ts: string, body: string, header: string) {
  const age = Math.abs(Date.now() / 1000 - Number(ts));
  if (!Number.isFinite(age) || age > TOLERANCE_SEC) return false;
  const key = secret.startsWith("whsec_") ? Buffer.from(secret.slice(6), "base64") : Buffer.from(secret);
  const expected = createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest();
  return header.split(" ").some((part) => {
    const sig = part.includes(",") ? part.split(",")[1]! : part;
    const got = Buffer.from(sig, "base64");
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}

function pick(o: unknown, ...paths: string[]): string | null {
  for (const p of paths) {
    let cur: unknown = o;
    for (const k of p.split(".")) cur = cur && typeof cur === "object" ? (cur as Record<string, unknown>)[k] : undefined;
    if (typeof cur === "string" && cur) return cur;
  }
  return null;
}

export async function POST(req: Request) {
  const secret = env().COMPOSIO_WEBHOOK_SECRET;
  if (!secret) return new Response("Webhook secret not configured", { status: 503 });
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_BODY) return new Response("Payload too large", { status: 413 });
  const body = await req.text();
  if (body.length > MAX_BODY) return new Response("Payload too large", { status: 413 });
  const id = req.headers.get("webhook-id") ?? "";
  const ts = req.headers.get("webhook-timestamp") ?? "";
  const sig = req.headers.get("webhook-signature") ?? "";
  if (!id || !ts || !sig || !verify(secret, id, ts, body, sig)) return new Response("Invalid signature", { status: 401 });

  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }
  const type = pick(payload, "type", "triggerSlug", "trigger_slug", "metadata.trigger_slug") ?? "unknown";
  const connectedAccountId = pick(payload, "data.connected_account_id", "data.connectedAccountId", "metadata.connected_account_id", "connected_account_id", "data.id");

  // Inbox first (idempotent on webhook-id), then process after responding.
  const [row] = await db
    .insert(webhookEvents)
    .values({ externalId: id, triggerSlug: type, connectedAccountId, payload: payload as object })
    .onConflictDoNothing()
    .returning();
  if (!row) return Response.json({ ok: true, duplicate: true });

  after(async () => {
    try {
      const [conn] = connectedAccountId
        ? await db.select().from(integrationConnections).where(eq(integrationConnections.composioConnectedAccountId, connectedAccountId))
        : [];
      if (!conn) {
        await db.update(webhookEvents).set({ status: "IGNORED", processedAt: new Date() }).where(eq(webhookEvents.id, row.id));
        return;
      }
      await db.update(webhookEvents).set({ workspaceId: conn.workspaceId }).where(eq(webhookEvents.id, row.id));
      if (/expired|revoked|disconnect/i.test(type)) {
        await db.update(integrationConnections).set({ status: "REAUTH_REQUIRED", lastError: type }).where(eq(integrationConnections.id, conn.id));
        await notifyRoles(db, conn.workspaceId, ["OWNER", "ADMIN"], { kind: "connection.reauth", title: "Ad account needs reconnecting", href: "/integrations", dedupeKey: `reauth:${conn.id}:${new Date().toISOString().slice(0, 10)}` });
      } else if (conn.status === "ACTIVE") {
        // Treat any provider trigger as a signal to pull: the sync engine's dedupe makes this safe.
        const accs = await db
          .select()
          .from(adAccounts)
          .where(and(eq(adAccounts.connectionId, conn.id), eq(adAccounts.selected, true), eq(adAccounts.paused, false)));
        const jobs = [];
        for (const a of accs) jobs.push(await createSyncJob({ workspaceId: conn.workspaceId, connectionId: conn.id, adAccountId: a.id, kind: "LEADS", trigger: "webhook" }));
        await dispatch(jobs.filter(Boolean).map((j) => j!.id));
      }
      await db.update(webhookEvents).set({ status: "PROCESSED", processedAt: new Date() }).where(eq(webhookEvents.id, row.id));
    } catch (e) {
      await db.update(webhookEvents).set({ status: "FAILED", error: String(e).slice(0, 500) }).where(eq(webhookEvents.id, row.id));
    }
  });

  return Response.json({ ok: true });
}
