import { composioMode } from "@/lib/env";
import type { AdsAdapter } from "./types";

let instance: AdsAdapter | null = null;

/** The only entry point to provider data. Everything else talks to this interface. */
export async function adapter(): Promise<AdsAdapter> {
  if (instance) return instance;
  if (composioMode() === "live") {
    const { LiveComposioAdapter } = await import("./live");
    instance = new LiveComposioAdapter();
  } else {
    const { SandboxAdapter } = await import("./sandbox");
    instance = new SandboxAdapter();
  }
  return instance;
}

/** Stable, tenant-scoped Composio user id (never an email). */
export const composioUserId = (workspaceId: string, userId: string) => `${workspaceId}:${userId}`;

export * from "./types";
