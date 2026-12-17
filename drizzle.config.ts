import { defineConfig } from "drizzle-kit";
import { parseDbUrl } from "./src/lib/db/url";

const o = parseDbUrl(process.env.DIRECT_URL ?? process.env.DATABASE_URL!);
export default defineConfig({
  schema: "./src/lib/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: { host: o.host, port: o.port, user: o.user, password: o.password, database: o.database, ssl: o.ssl === "require" },
});
