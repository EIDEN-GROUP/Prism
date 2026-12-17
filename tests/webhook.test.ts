/** DB-backed: requires DATABASE_URL pointing at a disposable database with migrations applied. */
import { createHmac, randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { inArray } from "drizzle-orm";

const { header } = vi.hoisted(() => ({ header: { xff: "" } }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": header.xff }), cookies: async () => ({}) }));
vi.mock("@/lib/env", () => ({ env: () => ({ COMPOSIO_WEBHOOK_SECRET: "s3cret" }), composioMode: () => "sandbox" }));
import { POST } from "@/app/api/webhooks/composio/route";
import { clientIp } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { webhookEvents } from "@/lib/db/schema";

const ids: string[] = [];
afterAll(async () => {
  await db.delete(webhookEvents).where(inArray(webhookEvents.externalId, ids));
});

function send({ id = randomUUID(), age = 0, secret = "s3cret", tamper = "" } = {}) {
  ids.push(id);
  const body = JSON.stringify({ type: "test" });
  const ts = String(Math.floor(Date.now() / 1000) - age);
  const sig = createHmac("sha256", secret).update(`${id}.${ts}.${body}`).digest("base64");
  return POST(new Request("http://x", { method: "POST", body: body + tamper, headers: { "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": `v1,${sig}` } }));
}

it("accepts a signed webhook once", async () => {
  const id = randomUUID();
  expect(await (await send({ id })).json()).toEqual({ ok: true });
  expect(await (await send({ id })).json()).toEqual({ ok: true, duplicate: true });
});

it("rejects a wrong secret, a changed body and an old timestamp", async () => {
  for (const bad of [{ secret: "other" }, { tamper: " " }, { age: 600 }]) expect((await send(bad)).status).toBe(401);
});

it("uses the address our proxy added, not one the visitor sent", async () => {
  header.xff = "1.2.3.4, 203.0.113.9";
  expect(await clientIp()).toBe("203.0.113.9");
});
