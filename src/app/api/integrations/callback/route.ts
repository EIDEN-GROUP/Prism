import { timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { adAccounts, integrationConnections } from "@/lib/db/schema";
import { getSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/rbac";
import { audit } from "@/lib/audit";
import { adapter } from "@/lib/composio";
import { env } from "@/lib/env";
import { createSyncJob, runSyncJob } from "@/lib/sync/engine";

export const dynamic = "force-dynamic";

const back = (q: string) => NextResponse.redirect(new URL(`/integrations?${q}`, env().APP_URL));
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * Composio redirects here after the provider consent screen. We never trust query params alone:
 * the state nonce must match, and the connection status is re-read from Composio server-side.
 */
export async function GET(req: Request) {
  const s = await getSession();
  const url = new URL(req.url);
  if (!s) return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(url.pathname + url.search)}`, env().APP_URL));
  if (!can(s.role, "integrations.manage")) return back("error=denied");
  const connId = url.searchParams.get("conn") ?? "";
  const state = url.searchParams.get("state") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(connId) || !state) return back("error=state");

  const [conn] = await db
    .select()
    .from(integrationConnections)
    .where(and(eq(integrationConnections.id, connId), eq(integrationConnections.workspaceId, s.workspace.id)));
  if (!conn || !conn.stateNonce || !conn.composioConnectedAccountId) return back("error=state");
  const [nonce, replaces] = conn.stateNonce.split(":");
  if (!same(nonce!, state)) return back("error=state");

  const status = await (await adapter()).getConnectionStatus(conn.composioConnectedAccountId).catch(() => ({ status: "FAILED" as const, reason: "lookup failed" }));
  if (status.status !== "ACTIVE") {
    await db.update(integrationConnections).set({ status: "ERROR", lastError: status.reason ?? `Composio status ${status.status}`, stateNonce: null }).where(eq(integrationConnections.id, conn.id));
    return back("error=connect");
  }
  const replaced = replaces && /^[0-9a-f-]{36}$/i.test(replaces) ? replaces : null;
  if (replaced) {
    // Signed in with another profile? Keep the connection that works instead of swapping it for one that sees nothing.
    const selected = await db.select({ ext: adAccounts.externalId }).from(adAccounts).where(and(eq(adAccounts.workspaceId, s.workspace.id), eq(adAccounts.connectionId, replaced), eq(adAccounts.selected, true)));
    const a = await adapter();
    const visible = await a
      .listAdAccounts({ provider: conn.provider, composioUserId: conn.composioUserId, connectedAccountId: conn.composioConnectedAccountId })
      .then((list) => new Set(list.map((x) => x.externalId)))
      .catch((e) => console.error("[reconnect] couldn't list ad accounts", e));
    if (!visible || selected.some((x) => !visible.has(x.ext))) {
      await a.disconnect(conn.composioConnectedAccountId).catch(() => {});
      await db.delete(integrationConnections).where(eq(integrationConnections.id, conn.id));
      return back(visible ? "error=accounts" : "error=connect");
    }
  }
  await db
    .update(integrationConnections)
    .set({ status: "ACTIVE", stateNonce: null, lastVerifiedAt: new Date(), lastError: null })
    .where(eq(integrationConnections.id, conn.id));

  if (replaced) {
    const [old] = await db.select().from(integrationConnections).where(and(eq(integrationConnections.id, replaced), eq(integrationConnections.workspaceId, s.workspace.id)));
    if (old) {
      // Move accounts to the new connection; discovery below re-attaches by external id, so nothing duplicates.
      await db.update(adAccounts).set({ connectionId: conn.id }).where(eq(adAccounts.connectionId, old.id));
      await db.update(integrationConnections).set({ status: "REVOKED" }).where(eq(integrationConnections.id, old.id));
      if (old.composioConnectedAccountId && old.composioConnectedAccountId !== conn.composioConnectedAccountId)
        await (await adapter()).disconnect(old.composioConnectedAccountId).catch(() => {});
    }
  }

  const job = await createSyncJob({ workspaceId: s.workspace.id, connectionId: conn.id, kind: "DISCOVER", trigger: "connect" });
  if (job) await runSyncJob(job.id);
  await audit({ workspaceId: s.workspace.id, userId: s.user.id }, replaces ? "integration.reconnected" : "integration.connected", { type: "connection", id: conn.id }, { provider: conn.provider });
  return back(`connected=${conn.id}`);
}
