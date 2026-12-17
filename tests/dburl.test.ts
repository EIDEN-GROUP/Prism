import { expect, it } from "vitest";
import { parseDbUrl } from "@/lib/db/url";
it("parses passwords with special chars", () => {
  const o = parseDbUrl("postgresql://postgres.abc:pa?ss#w@rd/x@aws-0-eu-west-3.pooler.supabase.com:6543/postgres");
  expect(o).toMatchObject({ user: "postgres.abc", password: "pa?ss#w@rd/x", host: "aws-0-eu-west-3.pooler.supabase.com", port: 6543, database: "postgres", ssl: "require" });
  expect(parseDbUrl("postgres://u:p%3Fq@localhost:5432/ads")).toMatchObject({ password: "p?q", host: "localhost", ssl: undefined });
  expect(parseDbUrl("postgresql://postgres:abc@db.x.supabase.co:5432/postgres?sslmode=require").password).toBe("abc");
});
