import type { Role } from "@/lib/db/schema";

export const ROLES: Role[] = ["OWNER", "ADMIN", "MANAGER", "AGENT", "ANALYST", "VIEWER"];

const matrix = {
  "leads.viewAll": ["OWNER", "ADMIN", "MANAGER", "ANALYST", "VIEWER"],
  "leads.edit": ["OWNER", "ADMIN", "MANAGER", "AGENT"],
  "leads.create": ["OWNER", "ADMIN", "MANAGER", "AGENT"],
  "leads.assign": ["OWNER", "ADMIN", "MANAGER"],
  "leads.merge": ["OWNER", "ADMIN", "MANAGER"],
  "leads.export": ["OWNER", "ADMIN", "MANAGER", "ANALYST"],
  "leads.viewPII": ["OWNER", "ADMIN", "MANAGER", "AGENT", "ANALYST"],
  "leads.rawPayload": ["OWNER", "ADMIN"],
  "campaigns.view": ["OWNER", "ADMIN", "MANAGER", "ANALYST", "VIEWER"],
  "analytics.view": ["OWNER", "ADMIN", "MANAGER", "ANALYST", "VIEWER"],
  "team.view": ["OWNER", "ADMIN", "MANAGER", "ANALYST"],
  "integrations.view": ["OWNER", "ADMIN", "MANAGER"],
  "integrations.manage": ["OWNER", "ADMIN"],
  "settings.manage": ["OWNER", "ADMIN"],
  "members.manage": ["OWNER", "ADMIN"],
  "audit.view": ["OWNER", "ADMIN"],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof matrix;

export function can(role: Role, perm: Permission) {
  return (matrix[perm] as readonly Role[]).includes(role);
}

/** Owners can only be granted by owners. */
export function canGrantRole(actor: Role, target: Role) {
  if (target === "OWNER") return actor === "OWNER";
  return actor === "OWNER" || actor === "ADMIN";
}
