import { z } from "zod";
import { audit } from "@/lib/audit";
import { rowsToLeads } from "@/lib/leads/csv";
import { importRows, markInbox, rowZ, workspaceForKey } from "@/lib/leads/import";
import { rateLimit } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const MAX_BODY = 1024 * 1024;
const cell = z.union([z.string(), z.number(), z.boolean(), z.null()]).transform((v) => (v == null ? "" : String(v)));
/** The header row, then up to 100 leads, exactly as they stand in the sheet. */
const bodyZ = z.object({ rows: z.array(z.array(cell).max(200)).min(1).max(101) });

/** New rows from the workspace's connected Google Sheet. The key only allows adding leads, never reading them. */
export async function POST(req: Request) {
  const ws = await workspaceForKey(/^Bearer (\S+)$/.exec(req.headers.get("authorization") ?? "")?.[1] ?? "");
  if (!ws) return Response.json({ error: "Unknown key. Connect the sheet again in Prism." }, { status: 401 });
  if (!(await rateLimit(`inbound:${ws}`, 120, 60))) return Response.json({ error: "Too many requests. Try again in a minute." }, { status: 429 });
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return new Response("Payload too large", { status: 413 });
  const text = await req.text();
  if (text.length > MAX_BODY) return new Response("Payload too large", { status: 413 });
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const body = bodyZ.safeParse(json);
  if (!body.success) return Response.json({ error: "Expected rows: a header row, then at most 100 leads." }, { status: 400 });
  const [head = [], ...data] = body.data.rows;
  const { rows, skipped } = rowsToLeads(data.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""]))));
  const result = rows.length ? await importRows(ws, z.array(rowZ).parse(rows), null) : { created: 0, existing: 0 };
  await markInbox(ws);
  if (result.created) await audit({ workspaceId: ws }, "lead.import", undefined, { via: "sheet", rows: rows.length, created: result.created });
  return Response.json({ ...result, skipped });
}
