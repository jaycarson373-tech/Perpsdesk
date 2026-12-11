const n2 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const n0 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

export const MINUS = "−";
const sign = (v: number) => (v > 0 ? "+" : v < 0 ? MINUS : "");

export const usd = (v: number) => `${Math.round(v * 100) < 0 ? MINUS : ""}$${n2.format(Math.abs(v))}`;
const cents = (v: number) => Math.round(v * 100) / 100;
export const usdSigned = (v: number) => `${sign(cents(v))}$${n2.format(Math.abs(v))}`;
export const usdCompact = (v: number) => `${v < 0 ? MINUS : ""}$${compact.format(Math.abs(v))}`;
export const int = (v: number) => n0.format(v);
export const num = (v: number, d = 2) => (v < 0 ? MINUS : "") + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
export const pct = (v: number, d = 1) => `${sign(v)}${Math.abs(v * 100).toFixed(d)}%`;
export const pctPlain = (v: number, d = 0) => `${(v * 100).toFixed(d)}%`;
/** Per-hour funding rate as a percentage, e.g. 0.0000125 -> "+0.00125%". */
export const rateH = (v: number | undefined | null) => (v == null ? "–" : `${sign(v)}${Math.abs(v * 100).toFixed(4)}%`);
export const bps = (v: number, d = 1) => `${sign(v)}${Math.abs(v).toFixed(d)}`;

export function px(v: number) {
  const d = v >= 1000 ? 1 : v >= 10 ? 2 : v >= 1 ? 4 : 5;
  return v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function ago(ts: number, now = Date.now()) {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d`;
}

export const clock = (ts: number) => new Date(ts).toISOString().slice(11, 19);

export const toneUsd = (v: number) => (Math.round(v * 100) > 0 ? "text-up" : Math.round(v * 100) < 0 ? "text-down" : "text-dim");
export const tone = (v: number) => (v > 1e-9 ? "text-up" : v < -1e-9 ? "text-down" : "text-dim");

export const strategyLabel: Record<string, string> = {
  funding_arb: "funding arb",
  spread_arb: "spread arb",
  market_making: "market making",
  fsvo: "FSVZO",
  hedged_volume: "hedged volume",
};
