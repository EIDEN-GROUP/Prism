"use client";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { fmtDuration, fmtMoney, fmtNum, fmtPct } from "@/lib/format";
import { useT } from "@/lib/i18n/client";

const axis = { fontSize: 11, fill: "#56657a" };

function TipBox({ title, rows }: { title: string; rows: { label: string; value: string; color: string }[] }) {
  return (
    <div className="rounded-md border border-line bg-card px-3 py-2 text-xs shadow-pop">
      <div className="mb-1 font-medium text-ink">{title}</div>
      {rows.map((r) => (
        <div key={r.label} className="flex items-center gap-2 py-0.5">
          <span className="size-2 rounded-sm" style={{ background: r.color }} />
          <span className="text-mute">{r.label}</span>
          <span className="num ml-auto pl-4 font-medium text-ink">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

/** `currency` is null when the spend mixes currencies: bars can't be compared then, so only leads show. */
export function SpendLeadsChart({ data, currency }: { data: { date: string; meta: number; google: number; leads: number }[]; currency: string | null }) {
  const t = useT();
  const fmtDay = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString(t.locale === "fr" ? "fr-FR" : "en-GB", { day: "numeric", month: "short" });
  const keys = [
    ...(currency && data.some((d) => d.meta) ? [["#1877f2", `${t("kpi.spend")} ${t("provider.META_ADS")}`]] : []),
    ...(currency && data.some((d) => d.google) ? [["#ea4335", `${t("kpi.spend")} ${t("provider.GOOGLE_ADS")}`]] : []),
    ["#0a2540", t("kpi.leads")],
  ];
  return (
    <>
    <ul className="mb-2 flex flex-wrap gap-x-5 gap-y-1 px-3 text-xs text-mute">
      {keys.map(([c, label]) => <li key={label} className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: c }} aria-hidden />{label}</li>)}
    </ul>
    <div className="h-[260px] w-full">
      <ResponsiveContainer>
        <ComposedChart data={data} margin={{ top: 8, right: 4, left: -8, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="#dfe6ee" />
          <XAxis dataKey="date" tickFormatter={fmtDay} tick={axis} tickLine={false} axisLine={false} minTickGap={24} />
          <YAxis yAxisId="s" hide={!currency} tick={axis} tickLine={false} axisLine={false} tickFormatter={(v) => fmtNum(v, t.locale, true)} width={44} />
          <YAxis yAxisId="l" orientation="right" tick={axis} tickLine={false} axisLine={false} width={32} allowDecimals={false} />
          <Tooltip
            cursor={{ fill: "rgba(0,85,166,0.06)" }}
            content={({ active, payload, label }) =>
              active && payload?.length ? (
                <TipBox
                  title={fmtDay(String(label))}
                  rows={[
                    ...(currency
                      ? [
                          { label: t("provider.META_ADS"), value: fmtMoney(Number(payload.find((p) => p.dataKey === "meta")?.value ?? 0), currency, t.locale), color: "#1877f2" },
                          { label: t("provider.GOOGLE_ADS"), value: fmtMoney(Number(payload.find((p) => p.dataKey === "google")?.value ?? 0), currency, t.locale), color: "#ea4335" },
                        ]
                      : []),
                    { label: t("kpi.leads"), value: fmtNum(Number(payload.find((p) => p.dataKey === "leads")?.value ?? 0), t.locale), color: "#0a2540" },
                  ]}
                />
              ) : null
            }
          />
          {currency && <Bar yAxisId="s" dataKey="meta" stackId="s" fill="#1877f2" fillOpacity={0.75} radius={[0, 0, 0, 0]} maxBarSize={22} animationDuration={700} />}
          {currency && <Bar yAxisId="s" dataKey="google" stackId="s" fill="#ea4335" fillOpacity={0.8} radius={[3, 3, 0, 0]} maxBarSize={22} animationDuration={700} />}
          <Line yAxisId="l" dataKey="leads" type="linear" stroke="#0a2540" strokeWidth={2} dot={false} animationDuration={900} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
    </>
  );
}

type Fmt = "num" | "pct" | "money" | "duration";

/** Formatting happens client-side: functions can't cross the server→client boundary. */
export function HBarChart({ data, format: kind, currency = "MAD", color = "#0055a6" }: { data: { name: string; value: number; highlight?: boolean }[]; format: Fmt; currency?: string; color?: string }) {
  const t = useT();
  const format = (v: number) =>
    kind === "pct" ? fmtPct(v, t.locale) : kind === "money" ? fmtMoney(v, currency, t.locale) : kind === "duration" ? fmtDuration(v, t.locale) : fmtNum(v, t.locale);
  const max = Math.max(...data.map((d) => d.value), 0) || 1;
  return (
    <ul className="space-y-3 px-2 text-[13px]">
      {data.map((d, i) => (
        <li key={i} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 sm:grid-cols-[minmax(0,11rem)_1fr_5.5rem]">
          <span className="truncate text-ink-2" title={d.name}>{d.name}</span>
          <span className="num text-right font-medium sm:order-last">{format(d.value)}</span>
          <span className="h-3 overflow-hidden rounded-full bg-paper-2 max-sm:col-span-2">
            <span className="block h-full origin-left animate-grow-x rounded-full" style={{ width: `${Math.max(1, (d.value / max) * 100)}%`, background: d.highlight ? "#8fb82a" : color }} />
          </span>
        </li>
      ))}
    </ul>
  );
}
