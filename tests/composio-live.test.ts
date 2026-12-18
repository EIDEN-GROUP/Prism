import { beforeEach, describe, expect, it, vi } from "vitest";

const { proxyExecute, link } = vi.hoisted(() => ({ proxyExecute: vi.fn(), link: vi.fn() }));
vi.mock("@composio/core", () => ({ Composio: class { tools = { proxyExecute }; connectedAccounts = { link }; authConfigs = { list: async () => ({ items: [{ id: "ac_shared", isComposioManaged: true }, { id: "ac_own", isComposioManaged: false }] }) }; } }));
vi.mock("@/lib/env", () => ({ env: () => ({ COMPOSIO_API_KEY: "test" }) }));
import { LiveComposioAdapter } from "@/lib/composio/live";

type Req = { endpoint: string; userId: string; parameters: { name: string; value: string | number }[] };
const query = (r: Req) => Object.fromEntries(r.parameters.map((p) => [p.name, p.value]));
const conn = { provider: "META_ADS" as const, composioUserId: "w:u", connectedAccountId: "ca_1" };

/** Serves `data` the way Graph does: `limit` rows per page plus an `after` cursor. */
function graph(data: Record<string, object[]>) {
  proxyExecute.mockImplementation(async (r: Req) => {
    const rows = data[r.endpoint];
    if (!rows) return { status: 400, data: { error: { message: "Unknown path" } } };
    const q = query(r);
    const start = Number(q.after ?? 0);
    const end = start + Number(q.limit);
    return { status: 200, data: { data: rows.slice(start, end), paging: { cursors: { after: String(end) }, ...(end < rows.length ? { next: "https://next" } : {}) } } };
  });
}
const many = (n: number, extra: object = {}) => Array.from({ length: n }, (_, i) => ({ id: String(i), name: `n${i}`, ...extra }));

describe("live Meta adapter", () => {
  beforeEach(() => {
    proxyExecute.mockReset();
  });
  const a = new LiveComposioAdapter();

  it("starts a second connection next to the working one, through your own app when there is one", async () => {
    link.mockResolvedValue({ id: "ca_new", redirectUrl: "https://connect" });
    expect(await a.startConnection({ provider: "META_ADS", composioUserId: "w:u", callbackUrl: "https://cb" })).toMatchObject({ connectedAccountId: "ca_new" });
    expect(link).toHaveBeenCalledWith("w:u", "ac_own", { callbackUrl: "https://cb", allowMultiple: true });
  });

  it("finds lead forms used by ads and on every page the user manages", async () => {
    graph({ "/act_9/ads": [{ id: "ad", creative: { object_story_spec: { link_data: { call_to_action: { value: { lead_gen_form_id: "777" } } } } } }], "/me/accounts": [{ id: "p1" }, { id: "p2" }], "/p1/leadgen_forms": many(130), "/p2/leadgen_forms": [{ id: "f", name: "F" }] });
    const forms = await a.listLeadForms(conn, "9");
    expect(forms).toHaveLength(132);
    expect(forms[0]).toMatchObject({ externalId: "777" });
    expect(forms.at(-1)).toEqual({ externalId: "f", name: "F", pageId: "p2" });
  });

  it("reads all leads of a busy form, filtered by date on every page", async () => {
    graph({ "/f1/leads": many(500, { created_time: "2026-12-01T10:00:00+0000", field_data: [{ name: "email", values: ["a@b.ma"] }] }) });
    const since = new Date("2026-11-01T00:00:00Z");
    const leads = await a.listLeads(conn, "act_1", { since, forms: [{ externalId: "f1", name: "F" }] });
    expect(new Set(leads.map((l) => l.externalId)).size).toBe(500);
    expect(proxyExecute).toHaveBeenCalledTimes(3);
    for (const [r] of proxyExecute.mock.calls) expect(JSON.parse(String(query(r).filtering))[0].value).toBe(+since / 1000);
  });

  it("pages through accounts, ad sets and ads", async () => {
    graph({ "/me/adaccounts": many(250), "/act_9/adsets": many(450, { campaign_id: "c" }), "/act_9/ads": many(450, { adset_id: "s" }) });
    expect(await a.listAdAccounts(conn)).toHaveLength(250);
    graph({ "/me/adaccounts": [{ id: "act_1", currency: "USD", amount_spent: "114382" }, { id: "act_2", currency: "JPY", amount_spent: "500" }], "/act_9/adsets": many(450, { campaign_id: "c" }), "/act_9/ads": many(450, { adset_id: "s" }) });
    expect((await a.listAdAccounts(conn)).map((x) => x.spent)).toEqual([1143.82, 500]);
    expect(await a.listAdGroups(conn, "9")).toHaveLength(450);
    expect(await a.listAds(conn, "act_9")).toHaveLength(450);
  });

  it("fails loudly when a list never ends, and keeps ids out of error classes", async () => {
    proxyExecute.mockResolvedValue({ status: 200, data: { data: [], paging: { cursors: { after: "x" }, next: "https://next" } } });
    await expect(a.listAds(conn, "9")).rejects.toThrow(/did not end/);
    graph({});
    await expect(a.listAds(conn, "1742930551")).rejects.toMatchObject({ errorClass: "VALIDATION" });
  });
});
