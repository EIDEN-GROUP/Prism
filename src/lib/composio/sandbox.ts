import { randomBytes } from "node:crypto";
import type {
  AdAccountDTO,
  AdDTO,
  AdGroupDTO,
  AdsAdapter,
  CampaignDTO,
  ConnRef,
  LeadDTO,
  LeadFormDTO,
  MetricDTO,
} from "./types";
import type { Provider } from "@/lib/db/schema";

/**
 * Deterministic simulated Meta/Google data. Same inputs always produce the same campaigns,
 * metrics and lead IDs, so the sync engine's idempotency and dedupe are exercised exactly as in
 * live mode. Leads appear over time (only those with a timestamp <= now are returned).
 */

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function rng(seed: string) {
  let a = hash(seed);
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T,>(r: () => number, arr: readonly T[]) => arr[Math.floor(r() * arr.length)]!;

const ACCOUNTS: Record<Provider, AdAccountDTO[]> = {
  META_ADS: [
    { externalId: "act_1029384756", name: "Eiden Academy · Formations", currency: "MAD", timezone: "Africa/Casablanca" },
    { externalId: "act_1029384757", name: "Eiden MICE · Espaces événementiels", currency: "MAD", timezone: "Africa/Casablanca" },
  ],
  GOOGLE_ADS: [
    { externalId: "4821930576", name: "Eiden Academy Search", currency: "MAD", timezone: "Africa/Casablanca" },
  ],
};

type CampaignSeed = { id: string; name: string; objective: string; budget: number; interest: string[]; start: number };
const CAMPAIGNS: Record<string, CampaignSeed[]> = {
  act_1029384756: [
    { id: "120210000000001", name: "Formation Marketing Digital · Agadir", objective: "OUTCOME_LEADS", budget: 220, interest: ["Marketing digital", "Community management"], start: 120 },
    { id: "120210000000002", name: "Excel & Power BI · Entreprises", objective: "OUTCOME_LEADS", budget: 160, interest: ["Excel avancé", "Power BI"], start: 120 },
    { id: "120210000000003", name: "Langues · Anglais professionnel", objective: "OUTCOME_LEADS", budget: 140, interest: ["Anglais professionnel", "Français des affaires"], start: 75 },
    { id: "120210000000004", name: "Retargeting · Visiteurs site", objective: "OUTCOME_LEADS", budget: 90, interest: ["Marketing digital", "Excel avancé", "Gestion de projet"], start: 45 },
  ],
  act_1029384757: [
    { id: "120220000000001", name: "Salles de séminaire · Souss-Massa", objective: "OUTCOME_LEADS", budget: 260, interest: ["Location salle séminaire", "Journée d'étude"], start: 120 },
    { id: "120220000000002", name: "Team building & incentives", objective: "OUTCOME_LEADS", budget: 180, interest: ["Team building", "Incentive"], start: 60 },
  ],
  "4821930576": [
    { id: "21877000101", name: "Search · formation agadir", objective: "SEARCH", budget: 200, interest: ["Gestion de projet", "Marketing digital"], start: 120 },
    { id: "21877000102", name: "Search · salle conférence agadir", objective: "SEARCH", budget: 170, interest: ["Location salle séminaire", "Conférence"], start: 120 },
    { id: "21877000103", name: "Performance Max · Academy", objective: "PERFORMANCE_MAX", budget: 150, interest: ["Excel avancé", "Anglais professionnel"], start: 40 },
  ],
};

const FIRST = ["Yassine", "Salma", "Hamza", "Imane", "Omar", "Khadija", "Mehdi", "Sara", "Youssef", "Nadia", "Anas", "Meryem", "Rachid", "Hiba", "Amine", "Fatima Zahra", "Karim", "Laila", "Othmane", "Zineb", "Ayoub", "Houda", "Soufiane", "Asmae", "Ilyas", "Ghita"];
const LAST = ["El Amrani", "Benali", "Ouhammou", "Bouzid", "Aït Lahcen", "Idrissi", "Tazi", "El Fassi", "Ait Baha", "Berrada", "Chraibi", "Lahlou", "Amzil", "Oubella", "Naciri", "Bakkali", "Essaidi", "Alaoui", "Agoumi", "Haddad"];
const CITIES = ["Agadir", "Agadir", "Agadir", "Inezgane", "Aït Melloul", "Taroudant", "Tiznit", "Marrakech", "Casablanca", "Essaouira"];
const WHEN = ["Ce mois-ci", "Le mois prochain", "Dans 3 mois", "Je me renseigne"];
const SIZE = ["1 personne", "2–5 personnes", "6–20 personnes", "Plus de 20"];

const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const ADSETS = ["Agadir 25–45", "Souss-Massa entreprises", "Lookalike clients"];

function campaignsFor(account: string) {
  return CAMPAIGNS[account] ?? [];
}

function dayMetrics(account: string, c: CampaignSeed, date: string, now = new Date()) {
  const r = rng(`${account}:${c.id}:${date}`);
  const d = new Date(date + "T00:00:00Z");
  const ageDays = Math.floor((Date.now() - d.getTime()) / 86400_000);
  if (ageDays > c.start) return null;
  const dow = d.getUTCDay();
  const weekday = dow === 0 ? 0.72 : dow === 6 ? 0.84 : 1;
  // Today is a partial day.
  const today = date === isoDate(now);
  const frac = today ? Math.max(0.05, (now.getUTCHours() * 60 + now.getUTCMinutes()) / 1440) : 1;
  const spend = c.budget * weekday * (0.82 + r() * 0.3) * frac;
  const cpm = c.objective === "SEARCH" ? 70 + r() * 40 : 22 + r() * 14;
  const impressions = Math.round((spend / cpm) * 1000);
  const ctr = c.objective === "SEARCH" ? 0.045 + r() * 0.03 : 0.009 + r() * 0.012;
  const clicks = Math.round(impressions * ctr);
  const cvr = c.objective === "SEARCH" ? 0.03 + r() * 0.025 : 0.04 + r() * 0.035;
  const leads = Math.round(clicks * cvr);
  return {
    spend: Math.round(spend * 100) / 100,
    impressions,
    reach: Math.round(impressions * (0.62 + r() * 0.2)),
    clicks,
    leads,
  };
}

export class SandboxAdapter implements AdsAdapter {
  readonly mode = "sandbox" as const;

  async startConnection(input: { provider: Provider; composioUserId: string; callbackUrl: string }) {
    const id = `sbx_${input.provider.toLowerCase()}_${randomBytes(6).toString("hex")}`;
    const url = new URL(input.callbackUrl);
    url.searchParams.set("status", "success");
    url.searchParams.set("connected_account_id", id);
    return { redirectUrl: url.toString(), connectedAccountId: id, authConfigId: "sandbox" };
  }
  async getConnectionStatus(id: string) {
    if (id.includes("expired")) return { status: "EXPIRED" as const, reason: "Sandbox: simulated expiry" };
    return { status: "ACTIVE" as const };
  }
  async disconnect() {}

  async grantedPermissions() {
    return null;
  }
  async listAdAccounts(conn: ConnRef) {
    return ACCOUNTS[conn.provider];
  }
  async listCampaigns(_c: ConnRef, account: string): Promise<CampaignDTO[]> {
    return campaignsFor(account).map((c) => ({
      externalId: c.id,
      name: c.name,
      status: "ACTIVE",
      objective: c.objective,
      dailyBudget: c.budget,
      startDate: isoDate(new Date(Date.now() - c.start * 86400_000)),
    }));
  }
  async listAdGroups(_c: ConnRef, account: string): Promise<AdGroupDTO[]> {
    return campaignsFor(account).flatMap((c) =>
      ADSETS.slice(0, 2 + (hash(c.id) % 2)).map((name, i) => ({
        externalId: `${c.id}${i + 1}`,
        campaignExternalId: c.id,
        name,
        status: "ACTIVE",
      })),
    );
  }
  async listAds(c: ConnRef, account: string): Promise<AdDTO[]> {
    const groups = await this.listAdGroups(c, account);
    return groups.flatMap((g) =>
      ["Vidéo témoignage", "Carrousel programme"].map((name, i) => ({
        externalId: `${g.externalId}0${i + 1}`,
        adGroupExternalId: g.externalId,
        name,
        status: "ACTIVE",
      })),
    );
  }
  async listLeadForms(conn: ConnRef, account: string): Promise<LeadFormDTO[]> {
    if (conn.provider !== "META_ADS") return [];
    return campaignsFor(account).map((c) => ({
      externalId: `form_${c.id}`,
      name: `Formulaire · ${c.name.split(" · ")[0]}`,
      pageId: "104857600000001",
    }));
  }
  async getDailyMetrics(_c: ConnRef, account: string, since: string, until: string): Promise<MetricDTO[]> {
    const out: MetricDTO[] = [];
    for (let d = new Date(since + "T00:00:00Z"); isoDate(d) <= until; d = new Date(d.getTime() + 86400_000)) {
      for (const c of campaignsFor(account)) {
        const m = dayMetrics(account, c, isoDate(d));
        if (m) out.push({ campaignExternalId: c.id, date: isoDate(d), ...m });
      }
    }
    return out;
  }
  async listLeads(conn: ConnRef, account: string, opts: { since: Date }): Promise<LeadDTO[]> {
    const now = new Date();
    const out: LeadDTO[] = [];
    const groups = await this.listAdGroups(conn, account);
    for (let d = new Date(isoDate(opts.since) + "T00:00:00Z"); d <= now; d = new Date(d.getTime() + 86400_000)) {
      const date = isoDate(d);
      for (const c of campaignsFor(account)) {
        const full = dayMetrics(account, c, date, new Date(date + "T23:59:59Z"));
        if (!full) continue;
        const cg = groups.filter((g) => g.campaignExternalId === c.id);
        for (let i = 0; i < full.leads; i++) {
          const r = rng(`${account}:${c.id}:${date}:lead:${i}`);
          // Business-hours weighted timestamp.
          const minutes = Math.floor((8 + r() * 14) * 60);
          const at = new Date(d.getTime() + minutes * 60_000 - 60 * 60_000); // Casablanca UTC+1 → UTC
          if (at > now || at < opts.since) continue;
          const first = pick(r, FIRST);
          const last = pick(r, LAST);
          const phone = `+2126${String(10000000 + Math.floor(r() * 89999999)).slice(0, 8)}`;
          const email =
            r() < 0.82
              ? `${first.split(" ")[0]!.toLowerCase()}.${last.replace(/[^a-zA-Z]/g, "").toLowerCase()}${Math.floor(r() * 90)}@${pick(r, ["gmail.com", "gmail.com", "outlook.fr", "yahoo.fr", "menara.ma"])}`
              : "";
          const group = cg[Math.floor(r() * cg.length)] ?? cg[0];
          const extId =
            conn.provider === "META_ADS"
              ? `${(hash(`${c.id}${date}${i}`) % 9e14) + 1e15}`
              : `lfs_${hash(`${c.id}${date}${i}`).toString(36)}`;
          const interest = pick(r, c.interest);
          const fields = [
            { key: "full_name", label: "Full name", value: `${first} ${last}` },
            { key: "phone_number", label: "Phone number", value: phone },
            ...(email ? [{ key: "email", label: "Email", value: email }] : []),
            { key: "city", label: "City", value: pick(r, CITIES) },
            { key: "interet", label: "Quelle offre vous intéresse ?", value: interest },
            { key: "delai", label: "Quand souhaitez-vous commencer ?", value: pick(r, WHEN) },
            ...(account === "act_1029384757" || c.name.includes("salle")
              ? [{ key: "participants", label: "Nombre de participants", value: pick(r, SIZE) }]
              : []),
          ];
          out.push({
            externalId: extId,
            createdAt: at.toISOString(),
            formExternalId: conn.provider === "META_ADS" ? `form_${c.id}` : `asset_${c.id}`,
            campaignExternalId: c.id,
            adGroupExternalId: group?.externalId ?? null,
            adExternalId: group ? `${group.externalId}0${1 + Math.floor(r() * 2)}` : null,
            fields,
            raw: { id: extId, created_time: at.toISOString(), field_data: fields.map((f) => ({ name: f.key, values: [f.value] })) },
          });
        }
      }
    }
    return out;
  }
}
