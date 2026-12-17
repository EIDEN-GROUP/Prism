import "server-only";
import { after } from "next/server";
import { isWorkerAlive, jobOptions, syncQueue } from "./bull";
import { runSyncJob } from "./engine";

/**
 * Hands jobs to the BullMQ worker when it's alive. Without a worker (local dev, or a deploy that
 * forgot to start it) jobs run in-process after the response is sent, sequentially, so the product
 * still works and the Integrations page tells admins to start the worker.
 */
export async function dispatch(jobIds: string[]) {
  if (!jobIds.length) return "none" as const;
  const q = syncQueue();
  if (q && (await isWorkerAlive())) {
    // Sequential chains (structure → metrics → leads) are preserved by the worker's per-account lock.
    for (const id of jobIds) await q.add("sync", { jobId: id }, { ...jobOptions, jobId: id });
    return "queued" as const;
  }
  after(async () => {
    for (const id of jobIds) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const r = await runSyncJob(id).catch((e) => ({ retry: false, status: "FAILED", error: String(e) }));
        if (!r.retry) break;
        await new Promise((res) => setTimeout(res, 2000 * (attempt + 1)));
      }
    }
  });
  return "inline" as const;
}
