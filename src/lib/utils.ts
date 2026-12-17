import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function normalizeEmail(v?: string | null) {
  const s = (v ?? "").trim().toLowerCase();
  return s && /.+@.+\..+/.test(s) ? s : null;
}

/** Normalizes Moroccan and international numbers to a comparable E.164-ish string. */
export function normalizePhone(v?: string | null) {
  if (!v) return null;
  let s = v.replace(/[^\d+]/g, "");
  if (!s) return null;
  if (s.startsWith("00")) s = "+" + s.slice(2);
  if (s.startsWith("0") && s.length === 10) s = "+212" + s.slice(1);
  if (/^[5-7]\d{8}$/.test(s)) s = "+212" + s;
  if (!s.startsWith("+")) s = "+" + s;
  s = s.replace(/^\+2120/, "+212"); // "+212 (0)6…"
  return s.length >= 8 ? s : null;
}

export function maskEmail(v?: string | null) {
  if (!v) return v ?? null;
  const [u, d] = v.split("@");
  return `${u.slice(0, 1)}•••@${d ?? ""}`;
}
export function maskPhone(v?: string | null) {
  if (!v) return v ?? null;
  return v.slice(0, 4) + " ••• •• " + v.slice(-2);
}

export function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
}

/** Where to go after sign-in. Parsed like a browser would, so "//evil.com" and "/\\evil.com" can't leave the app. */
export function safeNext(next: unknown) {
  const home = "/overview";
  if (typeof next !== "string" || !next.startsWith("/")) return home;
  const u = URL.parse(next, "http://app.invalid");
  // The parser collapses "/.//evil.com" to "//evil.com", so check the result too.
  return u?.origin === "http://app.invalid" && u.pathname !== "/" && !u.pathname.startsWith("//") ? u.pathname + u.search : home;
}

export function safeDiv(a: number | null, b: number) {
  return a != null && b ? a / b : null;
}

export function toNum(v: unknown): number {
  if (v == null) return 0;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}
