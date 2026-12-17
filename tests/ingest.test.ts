/** DB-backed: requires DATABASE_URL pointing at a disposable database with migrations applied. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { leadAnswers, leads, memberships, users, workspaces } from "@/lib/db/schema";
import { ingestLead } from "@/lib/leads/core";

let ws: string;
const agents: string[] = [];

beforeAll(async () => {
  const [w] = await db.insert(workspaces).values({ name: "Test WS", slug: `test-${Date.now()}` }).returning();
  ws = w!.id;
  for (const n of ["a", "b"]) {
    const [u] = await db.insert(users).values({ email: `${n}-${Date.now()}@test.ma`, name: n, passwordHash: "x" }).returning();
    agents.push(u!.id);
    await db.insert(memberships).values({ workspaceId: ws, userId: u!.id, role: "AGENT", available: true });
  }
});
afterAll(async () => {
  await db.delete(workspaces).where(eq(workspaces.id, ws));
  for (const a of agents) await db.delete(users).where(eq(users.id, a));
});

describe("ingestLead", () => {
  const fields = [
    { key: "full_name", label: "Full name", value: "Test Person" },
    { key: "phone_number", label: "Phone", value: "0661000001" },
    { key: "custom_q", label: "Budget ?", value: "10k" },
  ];
  it("is idempotent on provider lead id, including concurrent deliveries", async () => {
    const input = { workspaceId: ws, source: "META_ADS" as const, externalLeadId: "L-1", fields };
    const results = await Promise.all([ingestLead(input), ingestLead(input), ingestLead(input)]);
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(results.filter((r) => r.created).length).toBe(1);
    const rows = await db.select().from(leads).where(eq(leads.workspaceId, ws));
    expect(rows.length).toBe(1);
    const ans = await db.select().from(leadAnswers).where(eq(leadAnswers.leadId, rows[0]!.id));
    expect(ans.find((a) => a.questionKey === "custom_q")?.value).toBe("10k"); // unknown field preserved
  });
  it("keeps a second submission from the same person, flagged as possible duplicate", async () => {
    const r = await ingestLead({ workspaceId: ws, source: "GOOGLE_ADS", externalLeadId: "G-9", fields });
    expect(r.created).toBe(true);
    expect(r.duplicateOf).toBeDefined();
    const [l] = await db.select().from(leads).where(eq(leads.id, r.id));
    expect(l!.tags).toContain("possible-duplicate");
  });
  it("round-robins across available agents", async () => {
    const owners: string[] = [];
    for (let i = 0; i < 4; i++) {
      const r = await ingestLead({ workspaceId: ws, source: "MANUAL", fullName: `RR ${i}`, phone: `+21266100010${i}` });
      const [l] = await db.select().from(leads).where(eq(leads.id, r.id));
      owners.push(l!.ownerId!);
    }
    expect(new Set(owners).size).toBe(2);
    expect(owners[0]).not.toBe(owners[1]);
    expect(owners[0]).toBe(owners[2]);
  });
});
