import "server-only";
import { db } from "@/lib/db";
import { auditLogs } from "@/lib/db/schema";
import { clientIp } from "@/lib/auth/session";

export async function audit(
  ctx: { workspaceId: string; userId?: string | null },
  action: string,
  entity?: { type: string; id?: string | null },
  meta: Record<string, unknown> = {},
) {
  let ip: string | null = null;
  try {
    ip = await clientIp();
  } catch {
    /* outside a request (worker) */
  }
  await db.insert(auditLogs).values({
    workspaceId: ctx.workspaceId,
    userId: ctx.userId ?? null,
    action,
    entityType: entity?.type ?? null,
    entityId: entity?.id ?? null,
    meta,
    ip,
  });
}
