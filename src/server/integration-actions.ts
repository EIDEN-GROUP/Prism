"use server";
import { randomBytes } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { adAccounts, integrationConnections, syncJobs } from "@/lib/db/schema";
import { authorize } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { adapter, canReadLeads, composioUserId } from "@/lib/composio";
import { env } from "@/lib/env";
import { createSyncJob, getCursor, planInitialImport } from "@/lib/sync/engine";
import { dispatch } from "@/lib/sync/enqueue";
import { run, UserError } from "./action";

const providerZ = z.enum(["META_ADS", "GOOGLE_ADS"]);
const id = z.string().uuid();
const isoDate = (d: Date) => d.toISOString().slice(0, 10);

async function ownConnection(workspaceId: string, connectionId: string) {
  const [c] = await db
    .select()
    .from(integrationConnections)
    .where(and(eq(integrationConnections.id, id.parse(connectionId)), eq(integrationConnections.workspaceId, workspaceId)));
  if (!c) throw new UserError("Connection not found.");
  return c;
}

/** Starts a Composio connect flow. The browser only receives the Connect Link; no keys or tokens. */
export async function startConnect(provider: "META_ADS" | "GOOGLE_ADS", replacesConnectionId?: string) {
  return run(async () => {
    const s = await authorize("integrations.manage");
    const p = providerZ.parse(provider);
    if (replacesConnectionId) await ownConnection(s.workspace.id, replacesConnectionId);
    const nonce = randomBytes(18).toString("base64url");
    const cuid = composioUserId(s.workspace.id, s.user.id);
    const [conn] = await db
      .insert(integrationConnections)
      .values({
        workspaceId: s.workspace.id,
        provider: p,
        composioUserId: cuid,
        stateNonce: replacesConnectionId ? `${nonce}:${replacesConnectionId}` : nonce,
        status: "PENDING",
        createdByUserId: s.user.id,
      })
      .returning();
    const callback = new URL("/api/integrations/callback", env().APP_URL);
    callback.searchParams.set("conn", conn!.id);
    callback.searchParams.set("state", nonce);
    try {
      const a = await adapter();
      const res = await a.startConnection({ provider: p, composioUserId: cuid, callbackUrl: callback.toString() });
      await db
        .update(integrationConnections)
        .set({ composioConnectedAccountId: res.connectedAccountId, composioAuthConfigId: res.authConfigId ?? null })
        .where(eq(integrationConnections.id, conn!.id));
      await audit({ workspaceId: s.workspace.id, userId: s.user.id }, "integration.connect_started", { type: "connection", id: conn!.id }, { provider: p });
      return { redirectUrl: res.redirectUrl };
    } catch (e) {
      await db.delete(integrationConnections).where(eq(integrationConnections.id, conn!.id));
      console.error("[startConnect]", e);
      throw new UserError("Composio couldn't start the connection. Check the server's Composio configuration and try again.");
    }
  });
}

export async function saveAccountSelection(connectionId: string, selectedIds: string[]) {
  return run(async () => {
    const s = await authorize("integrations.manage");
    const conn = await ownConnection(s.workspace.id, connectionId);
    const ids = z.array(id).max(200).parse(selectedIds);
    const accounts = await db.select().from(adAccounts).where(eq(adAccounts.connectionId, conn.id));
    const newly = accounts.filter((a) => ids.includes(a.id) && !a.selected);
    await db.update(adAccounts).set({ selected: false }).where(eq(adAccounts.connectionId, conn.id));
    if (ids.length) await db.update(adAccounts).set({ selected: true }).where(and(eq(adAccounts.connectionId, conn.id), inArray(adAccounts.id, ids)));
    const jobIds: string[] = [];
    for (const a of newly) jobIds.push(...(await planInitialImport(s.workspace.id, a.id)));
    const mode = await dispatch(jobIds);
    await audit({ workspaceId: s.workspace.id, userId: s.user.id }, "integration.accounts_selected", { type: "connection", id: conn.id }, { selected: ids.length });
    revalidatePath("/integrations");
    return { started: newly.length, mode };
  });
}

export async function syncNow(adAccountId: string) {
  return run(async () => {
    const s = await authorize("integrations.manage");
    const [acc] = await db.select().from(adAccounts).where(and(eq(adAccounts.id, id.parse(adAccountId)), eq(adAccounts.workspaceId, s.workspace.id)));
    if (!acc?.connectionId) throw new UserError("Ad account not found.");
    const conn = await ownConnection(s.workspace.id, acc.connectionId);
    if (conn.status !== "ACTIVE") throw new UserError("Reconnect this account before syncing.");
    const base = { workspaceId: s.workspace.id, connectionId: conn.id, adAccountId: acc.id, trigger: "manual" };
    // Until the history is in, "Sync now" fetches all of it, not just the last days.
    if (!(await getCursor(acc.id, "metrics"))) {
      const mode = await dispatch(await planInitialImport(s.workspace.id, acc.id));
      revalidatePath("/integrations");
      return { mode };
    }
    const jobs = [
      await createSyncJob({ ...base, kind: "STRUCTURE" }),
      await createSyncJob({ ...base, kind: "METRICS", rangeStart: isoDate(new Date(Date.now() - 3 * 86400_000)), rangeEnd: isoDate(new Date()) }),
      canReadLeads(conn) ? await createSyncJob({ ...base, kind: "LEADS" }) : null,
    ].filter(Boolean);
    const mode = await dispatch(jobs.map((j) => j!.id));
    await audit({ workspaceId: s.workspace.id, userId: s.user.id }, "integration.sync_now", { type: "ad_account", id: acc.id });
    revalidatePath("/integrations");
    return { mode };
  });
}

export async function setAccountPaused(adAccountId: string, paused: boolean) {
  return run(async () => {
    const s = await authorize("integrations.manage");
    await db.update(adAccounts).set({ paused }).where(and(eq(adAccounts.id, id.parse(adAccountId)), eq(adAccounts.workspaceId, s.workspace.id)));
    await audit({ workspaceId: s.workspace.id, userId: s.user.id }, paused ? "integration.account_paused" : "integration.account_resumed", { type: "ad_account", id: adAccountId });
    revalidatePath("/integrations");
  });
}

export async function disconnect(connectionId: string) {
  return run(async () => {
    const s = await authorize("integrations.manage");
    const conn = await ownConnection(s.workspace.id, connectionId);
    if (conn.composioConnectedAccountId) {
      try {
        await (await adapter()).disconnect(conn.composioConnectedAccountId);
      } catch (e) {
        // Keep the connection: saying "disconnected" while Composio still holds access would be false.
        console.error("[disconnect]", e);
        throw new UserError("Composio couldn't remove the access, so this account is still connected. Try again.");
      }
    }
    await db.update(integrationConnections).set({ status: "REVOKED", stateNonce: null }).where(eq(integrationConnections.id, conn.id));
    await db.update(syncJobs).set({ status: "FAILED", errorClass: "EXPIRED_CONNECTION", errorMessage: "Disconnected", finishedAt: new Date() }).where(and(eq(syncJobs.connectionId, conn.id), eq(syncJobs.status, "QUEUED")));
    await audit({ workspaceId: s.workspace.id, userId: s.user.id }, "integration.disconnected", { type: "connection", id: conn.id }, { provider: conn.provider });
    revalidatePath("/integrations");
  });
}

export async function checkConnection(connectionId: string) {
  return run(async () => {
    const s = await authorize("integrations.manage");
    const conn = await ownConnection(s.workspace.id, connectionId);
    const job = await createSyncJob({ workspaceId: s.workspace.id, connectionId: conn.id, kind: "HEALTH", trigger: "manual" });
    if (job) await dispatch([job.id]);
    revalidatePath("/integrations");
  });
}

export async function removePending(connectionId: string) {
  return run(async () => {
    const s = await authorize("integrations.manage");
    const conn = await ownConnection(s.workspace.id, connectionId);
    if (conn.status !== "PENDING") throw new UserError("Only unfinished connections can be removed.");
    await db.delete(integrationConnections).where(eq(integrationConnections.id, conn.id));
    revalidatePath("/integrations");
  });
}
