/**
 * Phase-0 integration spike helper (blueprint §4, §14): fetches the live input schema of every
 * Composio action this app uses and writes docs/capability-matrix.json. Run before each release:
 *   COMPOSIO_API_KEY=... npm run composio:inspect
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { LiveComposioAdapter } from "../src/lib/composio/live";
import { ALL_ACTIONS } from "../src/lib/composio/actions";

async function main() {
  const a = new LiveComposioAdapter();
  const out = await a.inspect(ALL_ACTIONS);
  mkdirSync("docs", { recursive: true });
  writeFileSync("docs/capability-matrix.json", JSON.stringify({ checkedAt: new Date().toISOString(), actions: out }, null, 2));
  for (const [slug, r] of Object.entries(out)) console.log(`${(r as { ok: boolean }).ok ? "✓" : "✗"} ${slug}`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
