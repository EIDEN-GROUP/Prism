"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { authorize } from "@/lib/auth/session";
import { createInboxKey, importRows, removeInboxKey, rowZ } from "@/lib/leads/import";
import { run } from "./action";

/** Adds one batch from a lead file. */
export async function importLeads(input: z.input<typeof rowZ>[]) {
  return run(async () => {
    const s = await authorize("leads.assign");
    const rows = z.array(rowZ).min(1).max(100).parse(input);
    const result = await importRows(s.workspace.id, rows, s.user.id);
    await audit({ workspaceId: s.workspace.id, userId: s.user.id }, "lead.import", undefined, { rows: rows.length, created: result.created });
    revalidatePath("/leads");
    return result;
  });
}

export async function connectSheet() {
  return run(async () => {
    const s = await authorize("integrations.manage");
    const key = await createInboxKey(s.workspace.id);
    await audit({ workspaceId: s.workspace.id, userId: s.user.id }, "sheet.connect");
    revalidatePath("/integrations");
    return { key };
  });
}

export async function disconnectSheet() {
  return run(async () => {
    const s = await authorize("integrations.manage");
    await removeInboxKey(s.workspace.id);
    await audit({ workspaceId: s.workspace.id, userId: s.user.id }, "sheet.disconnect");
    revalidatePath("/integrations");
  });
}
