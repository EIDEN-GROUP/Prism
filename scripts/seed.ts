/**
 * Demo seed (sandbox mode only). Creates a workspace with a sales team, connects simulated Meta
 * and Google Ads accounts through the real sync engine, then simulates 90 days of sales work.
 *   npm run db:seed            → refuses if any user exists
 *   npm run db:seed -- --force → wipes demo workspace "eiden-demo" first
 */
import { eq, asc, inArray } from "drizzle-orm";
import { db } from "../src/lib/db";
import {
  activities,
  adAccounts,
  calls,
  integrationConnections,
  leads,
  memberships,
  notes,
  tasks,
  teams,
  users,
  workspaces,
} from "../src/lib/db/schema";
import { hashPassword } from "../src/lib/auth/password";
import { composioMode } from "../src/lib/env";
import { composioUserId } from "../src/lib/composio";
import { createSyncJob, planInitialImport, runSyncJob } from "../src/lib/sync/engine";

const PASSWORD = process.env.SEED_PASSWORD ?? "Eiden2026!demo";

function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function main() {
  if (composioMode() !== "sandbox") throw new Error("Seed only runs in sandbox mode (COMPOSIO_MODE=sandbox).");
  const force = process.argv.includes("--force");
  const existing = await db.select().from(users).limit(1);
  if (existing.length && !force) throw new Error("Users already exist. Re-run with --force to replace the demo workspace.");
  if (force) {
    await db.delete(workspaces).where(eq(workspaces.slug, "eiden-demo"));
    await db.delete(users).where(inArray(users.email, people.map((p) => p.email)));
  }

  const [ws] = await db.insert(workspaces).values({ name: "Eiden Academy", slug: "eiden-demo" }).returning();
  const [sales, mice] = await db
    .insert(teams)
    .values([
      { workspaceId: ws!.id, name: "Formations" },
      { workspaceId: ws!.id, name: "MICE & événements" },
    ])
    .returning();
  const hash = await hashPassword(PASSWORD);
  const ids: Record<string, string> = {};
  for (const p of people) {
    const [u] = await db.insert(users).values({ email: p.email, name: p.name, passwordHash: hash, locale: p.locale }).returning();
    ids[p.key] = u!.id;
    await db.insert(memberships).values({
      workspaceId: ws!.id,
      userId: u!.id,
      role: p.role,
      teamId: p.team === "sales" ? sales!.id : p.team === "mice" ? mice!.id : null,
      available: p.role === "AGENT",
    });
  }
  console.log(`Workspace ${ws!.id} with ${people.length} members`);

  // Connect simulated accounts through the same code path as the UI.
  for (const provider of ["META_ADS", "GOOGLE_ADS"] as const) {
    const [conn] = await db
      .insert(integrationConnections)
      .values({
        workspaceId: ws!.id,
        provider,
        composioUserId: composioUserId(ws!.id, ids.owner!),
        composioConnectedAccountId: `sbx_${provider.toLowerCase()}_seed${ws!.id.slice(0, 6)}`,
        composioAuthConfigId: "sandbox",
        status: "ACTIVE",
        label: provider === "META_ADS" ? "Eiden Business Manager" : "Eiden MCC",
        createdByUserId: ids.owner,
        lastVerifiedAt: new Date(),
      })
      .returning();
    const job = await createSyncJob({ workspaceId: ws!.id, connectionId: conn!.id, kind: "DISCOVER", trigger: "seed" });
    await runSyncJob(job!.id);
    const accs = await db.select().from(adAccounts).where(eq(adAccounts.connectionId, conn!.id));
    for (const a of accs) {
      await db.update(adAccounts).set({ selected: true }).where(eq(adAccounts.id, a.id));
      const jobs = await planInitialImport(ws!.id, a.id);
      for (const j of jobs) {
        const r = await runSyncJob(j);
        console.log(`  ${a.name}: ${r.status} ${r.rows} rows`);
      }
    }
  }

  await simulateSalesWork(ws!.id, ids);
  console.log(`\nDone. Sign in with owner@eiden.ma / ${PASSWORD}`);
  process.exit(0);
}

const people = [
  { key: "owner", name: "Marouane Akrich", email: "owner@eiden.ma", role: "OWNER" as const, team: null, locale: "fr" },
  { key: "admin", name: "Nora Belkadi", email: "admin@eiden.ma", role: "ADMIN" as const, team: null, locale: "fr" },
  { key: "manager", name: "Hicham Ouzzine", email: "manager@eiden.ma", role: "MANAGER" as const, team: "sales", locale: "fr" },
  { key: "a1", name: "Salma Idrissi", email: "salma@eiden.ma", role: "AGENT" as const, team: "sales", locale: "fr" },
  { key: "a2", name: "Youssef Amzil", email: "youssef@eiden.ma", role: "AGENT" as const, team: "sales", locale: "fr" },
  { key: "a3", name: "Imane Tazi", email: "imane@eiden.ma", role: "AGENT" as const, team: "mice", locale: "en" },
  { key: "analyst", name: "Karim Lahlou", email: "analyst@eiden.ma", role: "ANALYST" as const, team: null, locale: "en" },
];

async function simulateSalesWork(workspaceId: string, ids: Record<string, string>) {
  const all = await db.select().from(leads).where(eq(leads.workspaceId, workspaceId)).orderBy(asc(leads.submittedAt));
  const agents = [ids.a1!, ids.a2!, ids.a3!];
  const skill: Record<string, number> = { [ids.a1!]: 1.15, [ids.a2!]: 0.85, [ids.a3!]: 1.0 };
  const now = Date.now();
  const r = rng(42);
  const callRows: (typeof calls.$inferInsert)[] = [];
  const actRows: (typeof activities.$inferInsert)[] = [];
  const noteRows: (typeof notes.$inferInsert)[] = [];
  const taskRows: (typeof tasks.$inferInsert)[] = [];
  let updated = 0;

  for (const l of all) {
    const owner = l.ownerId ?? agents[Math.floor(r() * agents.length)]!;
    const ageH = (now - l.submittedAt.getTime()) / 3600_000;
    const sk = skill[owner] ?? 1;
    const patch: Partial<typeof leads.$inferInsert> = { ownerId: owner };
    // Some leads slip through the cracks, which is what the SLA alerts are for.
    if (ageH < 0.4 || (ageH < 6 && r() < 0.45) || r() < 0.07) {
      await db.update(leads).set(patch).where(eq(leads.id, l.id));
      continue; // still new
    }
    const respMin = Math.min(ageH * 60 - 1, Math.exp(Math.log(18 / sk) + (r() - 0.35) * 2.2));
    const t0 = new Date(l.submittedAt.getTime() + Math.max(2, respMin) * 60_000);
    const reachable = r() < 0.86;
    const attempts = reachable ? 1 + Math.floor(r() * 2) : 1 + Math.floor(r() * 3);
    let t = t0;
    for (let i = 0; i < attempts; i++) {
      const last = i === attempts - 1;
      const outcome = !reachable ? (r() < 0.15 ? "INVALID_NUMBER" : r() < 0.6 ? "NO_ANSWER" : "BUSY") : last ? "ANSWERED" : "NO_ANSWER";
      if (t.getTime() > now) break;
      callRows.push({ workspaceId, leadId: l.id, userId: owner, startedAt: t, durationSec: outcome === "ANSWERED" ? 60 + Math.floor(r() * 420) : 0, outcome });
      actRows.push({ workspaceId, leadId: l.id, userId: owner, type: "call", data: { outcome }, createdAt: t });
      t = new Date(t.getTime() + (3 + r() * 30) * 3600_000);
    }
    patch.firstContactedAt = t0;
    patch.lastActivityAt = t0;
    let status: typeof leads.$inferInsert.status = "CONTACTING";
    let outcome = reachable ? "INTERESTED" : "NO_ANSWER";
    if (!reachable && callRows.at(-1)?.outcome === "INVALID_NUMBER") {
      status = "DISQUALIFIED";
      outcome = "INVALID_NUMBER";
    } else if (reachable) {
      const q = r() < 0.47 * sk;
      if (!q) {
        status = r() < 0.6 ? "DISQUALIFIED" : "LOST";
        outcome = status === "DISQUALIFIED" ? (r() < 0.7 ? "NOT_INTERESTED" : "UNQUALIFIED") : "ARCHIVED";
        if (ageH < 48) { status = "CONTACTING"; outcome = "CALLBACK"; }
      } else {
        status = "QUALIFIED";
        outcome = "INTERESTED";
        patch.qualifiedAt = new Date(t0.getTime() + 600_000);
        if (ageH > 24 && r() < 0.58) {
          status = "APPOINTMENT";
          patch.appointmentAt = new Date(t0.getTime() + 86400_000);
          if (ageH > 72 && r() < 0.3 * sk) {
            status = "WON";
            outcome = "CUSTOMER";
            const mice = /salle|séminaire|team|incentive|conférence|journée/i.test(l.productInterest ?? "");
            patch.dealValue = String(Math.round((mice ? 5000 + r() * 16000 : 1800 + r() * 4200) / 100) * 100);
            patch.convertedAt = new Date(Math.min(now - 3600_000, t0.getTime() + (2 + r() * 12) * 86400_000));
          } else if (ageH > 240 && r() < 0.35) {
            status = "LOST";
            outcome = "ARCHIVED";
            patch.lostReason = r() < 0.5 ? "Budget" : "Chose a competitor";
          }
        }
      }
    }
    patch.status = status;
    patch.outcome = outcome;
    patch.priority = status === "APPOINTMENT" ? "HIGH" : r() < 0.06 ? "URGENT" : "NORMAL";
    actRows.push({ workspaceId, leadId: l.id, userId: owner, type: "status", data: { to: status }, createdAt: t0 });
    if (status === "WON") actRows.push({ workspaceId, leadId: l.id, userId: owner, type: "won", data: { value: patch.dealValue }, createdAt: patch.convertedAt! });
    if (reachable && r() < 0.4)
      noteRows.push({
        workspaceId,
        leadId: l.id,
        userId: owner,
        body: pickNote(r),
        createdAt: new Date(t0.getTime() + 300_000),
      });
    if ((status === "CONTACTING" || status === "QUALIFIED" || status === "APPOINTMENT") && ageH < 24 * 20) {
      const due = new Date(now + (r() - 0.3) * 4 * 86400_000);
      patch.nextFollowUpAt = due;
      taskRows.push({
        workspaceId,
        leadId: l.id,
        assigneeId: owner,
        createdById: owner,
        kind: status === "CONTACTING" ? "CALLBACK" : "FOLLOW_UP",
        title: status === "CONTACTING" ? "Rappeler" : status === "APPOINTMENT" ? "Confirmer le rendez-vous" : "Envoyer le devis",
        dueAt: due,
      });
    }
    await db.update(leads).set(patch).where(eq(leads.id, l.id));
    updated++;
  }
  for (let i = 0; i < callRows.length; i += 500) await db.insert(calls).values(callRows.slice(i, i + 500));
  for (let i = 0; i < actRows.length; i += 500) await db.insert(activities).values(actRows.slice(i, i + 500));
  for (let i = 0; i < noteRows.length; i += 500) await db.insert(notes).values(noteRows.slice(i, i + 500));
  for (let i = 0; i < taskRows.length; i += 500) await db.insert(tasks).values(taskRows.slice(i, i + 500));
  console.log(`Simulated work on ${updated}/${all.length} leads, ${callRows.length} calls, ${taskRows.length} tasks`);
}

const NOTES = [
  "Intéressée par la session de février, attend validation de son employeur.",
  "Demande un devis pour 12 participants, salle en U, pause-café incluse.",
  "A déjà suivi une formation chez un concurrent, sensible au prix.",
  "Préfère être contacté sur WhatsApp après 18h.",
  "Souhaite une version en anglais du programme.",
  "Rendez-vous sur place pour visiter les espaces.",
  "Budget validé côté entreprise, attend le bon de commande.",
];
const pickNote = (r: () => number) => NOTES[Math.floor(r() * NOTES.length)]!;

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
