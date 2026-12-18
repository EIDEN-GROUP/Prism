"use server";
import { and, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { customFields, memberships, sessions, teams, users, workspaces, type WorkspaceSettings } from "@/lib/db/schema";
import { authorize } from "@/lib/auth/session";
import { canGrantRole } from "@/lib/auth/rbac";
import { hashPassword, isStrongPassword, verifyPassword } from "@/lib/auth/password";
import { audit } from "@/lib/audit";
import { run, UserError } from "./action";

const roleZ = z.enum(["OWNER", "ADMIN", "MANAGER", "AGENT", "ANALYST", "VIEWER"]);

export async function updateWorkspace(input: { name: string; timezone: string; currency: string }) {
  return run(async () => {
    const s = await authorize("settings.manage");
    const d = z
      .object({
        name: z.string().trim().min(2).max(80),
        timezone: z.string().refine((tz) => { try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; } }, "Unknown timezone."),
        currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Use a 3-letter currency code."),
      })
      .parse(input);
    await db.update(workspaces).set(d).where(eq(workspaces.id, s.workspace.id));
    await audit({ workspaceId: s.workspace.id, userId: s.user.id }, "settings.workspace", { type: "workspace", id: s.workspace.id }, d);
    revalidatePath("/", "layout");
  });
}

export async function updateSettings(input: Partial<WorkspaceSettings>) {
  return run(async () => {
    const s = await authorize("settings.manage");
    const d = z
      .object({
        slaMinutes: z.coerce.number().int().min(1).max(10080),
        autoAssign: z.enum(["OFF", "ROUND_ROBIN"]),
        backfillDays: z.coerce.number().int().min(7).max(365),
        syncLeadsEveryMinutes: z.coerce.number().int().min(2).max(1440),
        syncMetricsEveryMinutes: z.coerce.number().int().min(30).max(1440),
        retentionDays: z.coerce.number().int().min(30).max(3650),
      })
      .partial()
      .parse(input);
    // Merged in the database, so it can't undo a sheet connected in the meantime.
    await db.update(workspaces).set({ settings: sql`${workspaces.settings} || ${JSON.stringify(d)}::jsonb` }).where(eq(workspaces.id, s.workspace.id));
    await audit({ workspaceId: s.workspace.id, userId: s.user.id }, "settings.update", { type: "workspace", id: s.workspace.id }, d);
    revalidatePath("/settings");
  });
}

export async function addMember(input: { name: string; email: string; role: string; teamId?: string; password: string }) {
  return run(async () => {
    const s = await authorize("members.manage");
    const d = z
      .object({
        name: z.string().trim().min(2).max(80),
        email: z.string().trim().toLowerCase().email("Enter a valid email."),
        role: roleZ,
        teamId: z.string().uuid().optional().or(z.literal("")),
        password: z.string(),
      })
      .parse(input);
    if (!canGrantRole(s.role, d.role)) throw new UserError("Only owners can add owners.");
    if (!isStrongPassword(d.password)) throw new UserError("Use at least 10 characters, with a letter and a number.");
    const teamId = d.teamId || null;
    if (teamId) {
      const [tm] = await db.select().from(teams).where(and(eq(teams.id, teamId), eq(teams.workspaceId, s.workspace.id)));
      if (!tm) throw new UserError("Team not found.");
    }
    let [u] = await db.select().from(users).where(eq(users.email, d.email));
    if (u) {
      const [m] = await db.select().from(memberships).where(and(eq(memberships.userId, u.id), eq(memberships.workspaceId, s.workspace.id)));
      if (m) throw new UserError("This person is already a member.");
    } else {
      [u] = await db.insert(users).values({ name: d.name, email: d.email, passwordHash: await hashPassword(d.password), locale: "fr" }).returning();
    }
    await db.insert(memberships).values({ workspaceId: s.workspace.id, userId: u!.id, role: d.role, teamId, available: d.role === "AGENT" });
    await audit({ workspaceId: s.workspace.id, userId: s.user.id }, "member.add", { type: "user", id: u!.id }, { role: d.role });
    revalidatePath("/settings");
  });
}

export async function updateMember(userId: string, patch: { role?: string; teamId?: string | null; available?: boolean; active?: boolean }) {
  return run(async () => {
    const s = await authorize("members.manage");
    const uid = z.string().uuid().parse(userId);
    const d = z.object({ role: roleZ.optional(), teamId: z.string().uuid().nullable().optional(), available: z.boolean().optional(), active: z.boolean().optional() }).parse(patch);
    const [m] = await db.select().from(memberships).where(and(eq(memberships.userId, uid), eq(memberships.workspaceId, s.workspace.id)));
    if (!m) throw new UserError("Member not found.");
    if (m.role === "OWNER" && s.role !== "OWNER") throw new UserError("Only owners can change an owner.");
    if (d.role && !canGrantRole(s.role, d.role)) throw new UserError("Only owners can grant the owner role.");
    if (uid === s.user.id && (d.active === false || (d.role && d.role !== s.role))) throw new UserError("You can't change your own role or deactivate yourself.");
    if (m.role === "OWNER" && (d.active === false || (d.role && d.role !== "OWNER"))) {
      const owners = await db.select().from(memberships).where(and(eq(memberships.workspaceId, s.workspace.id), eq(memberships.role, "OWNER"), eq(memberships.active, true)));
      if (owners.length <= 1) throw new UserError("A workspace needs at least one active owner.");
    }
    if (d.teamId) {
      const [tm] = await db.select().from(teams).where(and(eq(teams.id, d.teamId), eq(teams.workspaceId, s.workspace.id)));
      if (!tm) throw new UserError("Team not found.");
    }
    await db.update(memberships).set(d).where(eq(memberships.id, m.id));
    if (d.active === false) await db.delete(sessions).where(and(eq(sessions.userId, uid), eq(sessions.workspaceId, s.workspace.id)));
    await audit({ workspaceId: s.workspace.id, userId: s.user.id }, "member.update", { type: "user", id: uid }, d);
    revalidatePath("/settings");
  });
}

/** For a member who forgot theirs. They are signed out everywhere and sign in with the new one. */
export async function setMemberPassword(userId: string, password: string) {
  return run(async () => {
    const s = await authorize("members.manage");
    const uid = z.string().uuid().parse(userId);
    if (uid === s.user.id) throw new UserError("Change your own password under My account.");
    if (!isStrongPassword(String(password))) throw new UserError("Use at least 10 characters, with a letter and a number.");
    const all = await db.select().from(memberships).where(eq(memberships.userId, uid));
    const m = all.find((x) => x.workspaceId === s.workspace.id);
    if (!m) throw new UserError("Member not found.");
    if (m.role === "OWNER" && s.role !== "OWNER") throw new UserError("Only owners can change an owner.");
    // One login serves every workspace: an admin here must not gain access to someone else's.
    if (all.length > 1) throw new UserError("This person also belongs to another workspace, so their password can't be set from here.");
    await db.update(users).set({ passwordHash: await hashPassword(password) }).where(eq(users.id, uid));
    await db.delete(sessions).where(eq(sessions.userId, uid));
    await audit({ workspaceId: s.workspace.id, userId: s.user.id }, "member.password_set", { type: "user", id: uid });
  });
}

export async function addTeam(name: string) {
  return run(async () => {
    const s = await authorize("members.manage");
    const n = z.string().trim().min(2, "Name the team.").max(60).parse(name);
    await db.insert(teams).values({ workspaceId: s.workspace.id, name: n }).onConflictDoNothing();
    revalidatePath("/settings");
  });
}

export async function addCustomField(key: string, label: string) {
  return run(async () => {
    const s = await authorize("settings.manage");
    const k = z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_]{1,39}$/, "Keys use lowercase letters, digits and underscores.").parse(key);
    const l = z.string().trim().min(1).max(60).parse(label);
    await db.insert(customFields).values({ workspaceId: s.workspace.id, key: k, label: l }).onConflictDoNothing();
    await audit({ workspaceId: s.workspace.id, userId: s.user.id }, "settings.custom_field_add", { type: "custom_field", id: k });
    revalidatePath("/settings");
  });
}

export async function deleteCustomField(fieldId: string) {
  return run(async () => {
    const s = await authorize("settings.manage");
    await db.delete(customFields).where(and(eq(customFields.id, z.string().uuid().parse(fieldId)), eq(customFields.workspaceId, s.workspace.id)));
    revalidatePath("/settings");
  });
}

export async function changePassword(current: string, next: string) {
  return run(async () => {
    const s = await authorize();
    const [u] = await db.select().from(users).where(eq(users.id, s.user.id));
    if (!u || !(await verifyPassword(current, u.passwordHash))) throw new UserError("Current password is incorrect.");
    if (!isStrongPassword(next)) throw new UserError("Use at least 10 characters, with a letter and a number.");
    await db.update(users).set({ passwordHash: await hashPassword(next) }).where(eq(users.id, u.id));
    // Sign out other devices.
    const others = await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, u.id));
    for (const o of others) if (o.id !== s.sessionId) await db.delete(sessions).where(eq(sessions.id, o.id));
    await audit({ workspaceId: s.workspace.id, userId: s.user.id }, "user.password_changed", { type: "user", id: u.id });
  });
}
