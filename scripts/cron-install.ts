/**
 * Schedules the live site's background work with Supabase Cron, so no worker is needed.
 *   npm run cron:install -- https://prism.eiden-group.com
 * Safe to run again: it replaces the schedule, for example after changing CRON_SECRET.
 */
import postgres from "postgres";
import { parseDbUrl } from "../src/lib/db/url";

async function main() {
  const site = new URL(process.argv[2] ?? "").origin;
  const { DIRECT_URL, CRON_SECRET } = process.env;
  if (!site.startsWith("https://") || !DIRECT_URL || !CRON_SECRET) throw new Error("Usage: npm run cron:install -- https://<live site> (needs DIRECT_URL and CRON_SECRET in .env)");
  const sql = postgres({ ...parseDbUrl(DIRECT_URL), max: 1 });
  try {
    await sql`create extension if not exists pg_cron`;
    await sql`create extension if not exists pg_net`;
    await sql.begin(async (tx) => {
      // In Vault, encrypted: the schedule itself only names it.
      const [old] = await tx`select id from vault.secrets where name = 'prism_cron_secret'`;
      if (old) await tx`select vault.update_secret(${old.id}, ${CRON_SECRET})`;
      else await tx`select vault.create_secret(${CRON_SECRET}, 'prism_cron_secret')`;
      const call = (path: string) =>
        `select net.http_get(url := '${site}${path}', timeout_milliseconds := 60000, headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'prism_cron_secret')))`;
      await tx`select cron.schedule('prism-tick', '*/2 * * * *', ${call("/api/cron/tick")})`;
      await tx`select cron.schedule('prism-nightly', '20 2 * * *', ${call("/api/cron/tick?retention=1")})`;
      // Supabase keeps every run; a run every two minutes adds up.
      await tx`select cron.schedule('prism-clean', '40 2 * * *', ${"delete from cron.job_run_details where end_time < now() - interval '7 days'"})`;
    });
    console.table(await sql`select jobname, schedule, active from cron.job where jobname like 'prism-%' order by 1`);
  } finally {
    await sql.end();
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
