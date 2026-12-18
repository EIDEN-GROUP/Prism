import { describe, expect, it } from "vitest";
import { normalizeEmail, normalizePhone, maskPhone, safeNext } from "@/lib/utils";
import { mapCanonical, statusSideEffects } from "@/lib/leads/core";
import { classifyError } from "@/lib/composio/types";
import { can, canGrantRole } from "@/lib/auth/rbac";
import { bucket } from "@/components/app/overview/dot-matrix";
import { biggestDrop, niceTicks } from "@/components/app/overview/funnel-card";
import { SandboxAdapter } from "@/lib/composio/sandbox";
import { translate, dictionaries } from "@/lib/i18n/dict";

describe("normalization", () => {
  it("normalizes Moroccan numbers to E.164", () => {
    expect(normalizePhone("0661 23 45 67")).toBe("+212661234567");
    expect(normalizePhone("00212661234567")).toBe("+212661234567");
    expect(normalizePhone("+212 6 61-23-45-67")).toBe("+212661234567");
    expect(normalizePhone("212661234567")).toBe("+212661234567");
    expect(normalizePhone("661234567")).toBe("+212661234567");
    expect(normalizePhone("+212 (0)661 23 45 67")).toBe("+212661234567");
    expect(normalizePhone("+33 6 12 34 56 78")).toBe("+33612345678");
    expect(normalizePhone("abc")).toBeNull();
  });
  it("normalizes emails", () => {
    expect(normalizeEmail("  Salma@Gmail.COM ")).toBe("salma@gmail.com");
    expect(normalizeEmail("nope")).toBeNull();
  });
  it("masks phones", () => expect(maskPhone("+212661234567")).toContain("•••"));
});

describe("lead field mapping", () => {
  it("maps provider questions to canonical fields and keeps unknowns out", () => {
    const m = mapCanonical([
      { key: "first_name", label: "First name", value: "Imane" },
      { key: "last_name", label: "Last name", value: "Tazi" },
      { key: "phone_number", label: "Phone", value: "+212600000000" },
      { key: "email", label: "Email", value: "i@x.ma" },
      { key: "city", label: "City", value: "Agadir" },
      { key: "interet", label: "Quelle offre vous intéresse ?", value: "Excel avancé" },
    ]);
    expect(m).toEqual({ fullName: "Imane Tazi", phone: "+212600000000", email: "i@x.ma", city: "Agadir", productInterest: "Excel avancé" });
  });
  it("doesn't take an education-level question for the course wanted", () => {
    const level = { key: "niveau", label: "Niveau de formation", value: "Bac+3" };
    expect(mapCanonical([level, { key: "offre", label: "Offre", value: "Excel" }]).productInterest).toBe("Excel");
    expect(mapCanonical([level]).productInterest).toBeNull();
  });
  it("records the first time a funnel stage is reached", () => {
    const base = { firstContactedAt: null, convertedAt: null, qualifiedAt: null, appointmentAt: null };
    const p = statusSideEffects("WON", base);
    expect(p.firstContactedAt).toBeInstanceOf(Date);
    expect(p.qualifiedAt).toBeInstanceOf(Date);
    expect(p.appointmentAt).toBeInstanceOf(Date);
    expect(p.convertedAt).toBeInstanceOf(Date);
    const lost = statusSideEffects("LOST", { ...base, qualifiedAt: new Date(1) });
    expect(lost.qualifiedAt).toBeUndefined(); // history kept
    expect(lost.convertedAt).toBeNull();
  });
});

describe("provider error classification", () => {
  it.each([
    ["Error validating access token: Session has expired", "EXPIRED_CONNECTION"],
    ["(#17) User request limit reached", "RATE_LIMIT"],
    ["(#200) Requires leads_retrieval permission", "PERMISSION"],
    ["Unrecognized field 'foo'", "UNSUPPORTED_FIELD"],
    ["Invalid parameter for act_1742930551", "VALIDATION"],
    ["Failed to generate response: invalid field", "VALIDATION"],
    ["returned 503", "PROVIDER_OUTAGE"],
    ["fetch failed: ECONNRESET", "PROVIDER_OUTAGE"],
  ])("%s → %s", (msg, cls) => expect(classifyError(msg).errorClass).toBe(cls));
  it("marks transient errors retryable", () => {
    expect(classifyError("429 too many requests").retryable).toBe(true);
    expect(classifyError("permission denied").retryable).toBe(false);
  });
});

describe("RBAC", () => {
  it("restricts sensitive actions", () => {
    expect(can("AGENT", "leads.viewAll")).toBe(false);
    expect(can("AGENT", "leads.export")).toBe(false);
    expect(can("VIEWER", "leads.viewPII")).toBe(false);
    expect(can("ANALYST", "leads.export")).toBe(true);
    expect(can("MANAGER", "integrations.manage")).toBe(false);
    expect(can("ADMIN", "integrations.manage")).toBe(true);
  });
  it("only owners grant owner", () => {
    expect(canGrantRole("ADMIN", "OWNER")).toBe(false);
    expect(canGrantRole("OWNER", "OWNER")).toBe(true);
    expect(canGrantRole("ADMIN", "MANAGER")).toBe(true);
    expect(canGrantRole("MANAGER", "AGENT")).toBe(false);
  });
});

describe("sandbox adapter", () => {
  const a = new SandboxAdapter();
  const conn = { provider: "META_ADS" as const, composioUserId: "w:u", connectedAccountId: "sbx" };
  it("is deterministic (stable lead ids across calls)", async () => {
    const since = new Date(Date.now() - 5 * 86400_000);
    const x = await a.listLeads(conn, "act_1029384756", { since });
    const y = await a.listLeads(conn, "act_1029384756", { since });
    expect(x.length).toBeGreaterThan(0);
    expect(x.map((l) => l.externalId)).toEqual(y.map((l) => l.externalId));
    expect(new Set(x.map((l) => l.externalId)).size).toBe(x.length);
    expect(x.every((l) => new Date(l.createdAt) <= new Date())).toBe(true);
  });
});

describe("i18n", () => {
  it("has every English key in French", () => {
    const missing = Object.keys(dictionaries.en).filter((k) => !(k in dictionaries.fr));
    expect(missing).toEqual([]);
  });
  it("interpolates", () => expect(translate("fr", "leads.assigned", { n: 3 })).toBe("3 leads attribués"));
});

it("only returns to a page of this app after login", () => {
  expect(safeNext("/leads?status=NEW")).toBe("/leads?status=NEW");
  for (const bad of ["https://evil.com", "//evil.com", "/\\evil.com", "/.//evil.com", "/\t/evil.com", "javascript:alert(1)", "/", "", null, ["/leads"]]) expect(safeNext(bad)).toBe("/overview");
});

it("splits days into even runs and keeps every lead", () => {
  const days = Array.from({ length: 31 }, (_, i) => ({ date: String(i), value: 1 }));
  const runs = bucket(days);
  expect(runs.length).toBeLessThanOrEqual(14);
  expect(runs.reduce((n, r) => n + r.value, 0)).toBe(31);
  expect(runs.at(-1)).toMatchObject({ to: "30", value: 3 });
});

it("finds the biggest drop and draws an axis that covers the tallest bar", () => {
  expect(biggestDrop([100, 90, 20, 10])).toBe(2);
  expect(biggestDrop([0, 0, 0])).toBe(1);
  for (const max of [0, 1, 3, 87, 1276]) expect(niceTicks(max).at(-1)).toBeGreaterThanOrEqual(max);
});
