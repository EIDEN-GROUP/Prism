import { expect, it, vi } from "vitest";
import { forServerless, parseDbUrl } from "@/lib/db/url";
it("parses passwords with special chars", () => {
  const o = parseDbUrl("postgresql://postgres.abc:pa?ss#w@rd/x@aws-0-eu-west-3.pooler.supabase.com:6543/postgres");
  expect(o).toMatchObject({ user: "postgres.abc", password: "pa?ss#w@rd/x", host: "aws-0-eu-west-3.pooler.supabase.com", port: 6543, database: "postgres", ssl: "require" });
  expect(parseDbUrl("postgres://u:p%3Fq@localhost:5432/ads")).toMatchObject({ password: "p?q", host: "localhost", ssl: undefined });
  expect(parseDbUrl("postgresql://postgres:abc@db.x.supabase.co:5432/postgres?sslmode=require").password).toBe("abc");
});
it("uses the shared pooler on serverless hosts, only for Supabase's session pooler", () => {
  const port = (u: string) => forServerless(parseDbUrl(u)).port;
  expect(port("postgresql://postgres.abc:x@aws-1-eu-west-3.pooler.supabase.com:5432/postgres")).toBe(6543);
  expect(port("postgresql://postgres.abc:x@aws-1-eu-west-3.pooler.supabase.com:6543/postgres")).toBe(6543);
  expect(port("postgresql://postgres:x@db.x.supabase.co:5432/postgres")).toBe(5432);
  expect(port("postgres://u:x@localhost:5432/ads")).toBe(5432);
});
it("sends one query at a time on the shared pooler, which otherwise mixes up answers", async () => {
  const before = globalThis.__pg;
  globalThis.__pg = undefined;
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("DATABASE_URL", "postgresql://postgres.abc:x@aws-1-eu-west-3.pooler.supabase.com:5432/postgres");
  vi.resetModules();
  const { db } = await import("@/lib/db");
  expect(db.$client.options).toMatchObject({ port: [6543], prepare: false, max_pipeline: 1 });
  vi.unstubAllEnvs();
  vi.resetModules();
  globalThis.__pg = before;
});
