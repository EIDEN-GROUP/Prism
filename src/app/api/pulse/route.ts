import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/** A short text that changes when something on screen may have changed. Every part reads an index. */
export async function GET() {
  const s = await getSession();
  if (!s) return new Response(null, { status: 401 });
  const ws = s.workspace.id;
  const [row] = await db.execute<{ v: string }>(sql`select concat_ws('|',
    (select max(updated_at) from leads where workspace_id = ${ws}),
    (select max(started_at) from calls where workspace_id = ${ws}),
    (select count(*) from tasks where workspace_id = ${ws} and done = false),
    (select string_agg(status::text || rows_upserted, ',') from (select status, rows_upserted from sync_jobs where workspace_id = ${ws} order by created_at desc limit 10) j),
    (select count(*) from notifications where user_id = ${s.user.id} and read_at is null)) as v`);
  return Response.json({ v: row?.v ?? "" }, { headers: { "cache-control": "no-store" } });
}
