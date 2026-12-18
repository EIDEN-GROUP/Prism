import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { isSyncAlive } from "@/lib/sync/status";
import { composioMode } from "@/lib/env";

export const dynamic = "force-dynamic";

export async function GET() {
  let database = false;
  try {
    await db.execute(sql`select 1`);
    database = true;
  } catch {}
  const worker = database && (await isSyncAlive());
  return Response.json({ ok: database, database, worker, composio: composioMode() }, { status: database ? 200 : 503 });
}
