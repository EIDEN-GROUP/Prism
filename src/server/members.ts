import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { memberships, users } from "@/lib/db/schema";

export async function listMembers(workspaceId: string, activeOnly = true) {
  return db
    .select({ id: users.id, name: users.name, email: users.email, role: memberships.role, active: memberships.active, teamId: memberships.teamId, available: memberships.available })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.workspaceId, workspaceId), activeOnly ? eq(memberships.active, true) : undefined))
    .orderBy(asc(users.name));
}
export type Member = Awaited<ReturnType<typeof listMembers>>[number];
