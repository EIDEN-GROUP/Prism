import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().optional(),
  APP_URL: z.string().url().default("http://localhost:3000"),
  COMPOSIO_API_KEY: z.string().optional(),
  COMPOSIO_WEBHOOK_SECRET: z.string().optional(),
  /** live = real Composio; sandbox = deterministic simulated provider data for local dev and tests. */
  COMPOSIO_MODE: z.enum(["live", "sandbox"]).optional(),
  COMPOSIO_META_AUTH_CONFIG_ID: z.string().optional(),
  COMPOSIO_GOOGLE_AUTH_CONFIG_ID: z.string().optional(),
  CRON_SECRET: z.string().optional(),
});

let cached: z.infer<typeof schema> | null = null;
export function env() {
  if (!cached) cached = schema.parse(process.env);
  return cached;
}

export function composioMode(): "live" | "sandbox" {
  const e = env();
  if (e.COMPOSIO_MODE) return e.COMPOSIO_MODE;
  return e.COMPOSIO_API_KEY ? "live" : "sandbox";
}
