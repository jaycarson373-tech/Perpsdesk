import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { suiteOf, variantLabel } from "../accounts/accounts.js";

/**
 * Per-account ledger: every account on one line, so each of the 100 is accounted for.
 * Balance, PnL (realized / unrealized), fees, funding, volume, maker %, trades, arb legs opened,
 * average OI, OI-days, points, cost per point, cost per $1M volume, cost per $1k OI-day.
 * Then roll-ups by wallet, venue, strategy and setup.
 *
 * Sources (all optional except accounts):
 *   --url       running worker (/api/state): live equity incl. open-position marks. Falls back to DATA_DIR files.
 *   DATA_DIR    accounts.json, ledger.json, fills.jsonl, audit.jsonl, points.jsonl
 *   --samples   paper.jsonl from `paper:sample` (gives average OI and OI-days)
 * Output: --md (default DATA_DIR/desk_accounts.md) and --csv (default DATA_DIR/desk_accounts.csv).
 *
 * Cost = -(net PnL after fees and funding). Negative cost = the account made money while farming.
 */

export interface SnapAccount {
  id: string; wallet: string; venue: string; strategy: string; variant: Record<string, unknown>;
  active?: boolean; blockedReason?: string | null;
  capitalUsd: number; equityUsd: number; realizedPnlUsd: number; unrealizedPnlUsd: number;
  feesUsd: number; fundingUsd: number; volumeUsd: number; makerVolumeUsd: number; notionalUsd: number;
  positions?: { symbol: string; sizeBase: number }[];
}
export interface Activity { trades: number; symbols: Set<string>; faOpens: number; saOpens: number; hvOpens?: number; firstTs?: number; lastTs?: number }
export interface PointsRow { accountId: string; points: number }
export interface SampleRow { ts: number; accounts: { id: string; notionalUsd: number }[] }

export interface LedgerRow {
  wallet: string; venue: string; id: string; suite: string; strategy: string; setup: string; status: string;
  startUsd: number; equityUsd: number; pnlUsd: number; pnlPct: number; realizedUsd: number; unrealizedUsd: number;
  feesUsd: number; fundingUsd: number; volumeUsd: number; makerPct: number | null; trades: number; symbols: string;
  faLegs: number; saLegs: number; hvLegs: number; didFundingArb: boolean; didSpreadArb: boolean; didHedgedVolume: boolean;
  avgOiUsd: number | null; oiDays: number | null; openPositions: number;
  points: number | null; costPerPoint: number | null; costPer1mVol: number | null; costPer1kOiDay: number | null;
}

/** OI-hours per account by trapezoid over the samples, plus the window length. */
export function oiHours(samples: SampleRow[]) {
  const m = new Map<string, number>();
  for (let i = 1; i < samples.length; i++) {
    const dt = (samples[i].ts - samples[i - 1].ts) / 3.6e6;
    const prev = new Map(samples[i - 1].accounts.map((a) => [a.id, a.notionalUsd]));
    for (const a of samples[i].accounts) m.set(a.id, (m.get(a.id) ?? 0) + dt * ((a.notionalUsd + (prev.get(a.id) ?? a.notionalUsd)) / 2));
  }
  const hours = samples.length > 1 ? (samples[samples.length - 1].ts - samples[0].ts) / 3.6e6 : 0;
  return { byAccount: m, hours };
}

export function buildLedger(accounts: SnapAccount[], activity: Map<string, Activity>, points: PointsRow[], samples: SampleRow[]): LedgerRow[] {
  const pts = new Map<string, number>();
  for (const p of points) pts.set(p.accountId, (pts.get(p.accountId) ?? 0) + p.points);
  const oi = oiHours(samples);
  return accounts.map((a) => {
    const act = activity.get(a.id);
    const pnl = a.equityUsd - a.capitalUsd;
    const cost = -pnl;
    const p = pts.get(a.id) ?? null;
    const oiH = oi.byAccount.get(a.id);
    const oiDays = oiH === undefined ? null : oiH / 24;
    const open = (a.positions ?? []).filter((x) => x.sizeBase).length;
    return {
      wallet: a.wallet, venue: a.venue, id: a.id, suite: suiteOf(a), strategy: a.strategy,
      setup: variantLabel({ strategy: a.strategy, variant: a.variant as Parameters<typeof variantLabel>[0]["variant"] }),
      status: a.active === false ? `off${a.blockedReason ? `: ${a.blockedReason}` : ""}` : "on",
      startUsd: a.capitalUsd, equityUsd: a.equityUsd, pnlUsd: pnl, pnlPct: a.capitalUsd ? (pnl / a.capitalUsd) * 100 : 0,
      realizedUsd: a.realizedPnlUsd, unrealizedUsd: a.unrealizedPnlUsd, feesUsd: a.feesUsd, fundingUsd: a.fundingUsd,
      volumeUsd: a.volumeUsd, makerPct: a.volumeUsd > 0 ? (a.makerVolumeUsd / a.volumeUsd) * 100 : null,
      trades: act?.trades ?? 0, symbols: [...(act?.symbols ?? [])].sort().join(" "),
      faLegs: act?.faOpens ?? 0, saLegs: act?.saOpens ?? 0, hvLegs: act?.hvOpens ?? 0, didFundingArb: (act?.faOpens ?? 0) > 0, didSpreadArb: (act?.saOpens ?? 0) > 0, didHedgedVolume: (act?.hvOpens ?? 0) > 0,
      avgOiUsd: oiH === undefined || oi.hours <= 0 ? null : oiH / oi.hours, oiDays, openPositions: open,
      points: p, costPerPoint: p ? cost / p : null,
      costPer1mVol: a.volumeUsd > 0 ? (cost / a.volumeUsd) * 1e6 : null,
      costPer1kOiDay: oiDays ? (cost / oiDays) * 1e3 : null,
    };
  });
}

interface Group { n: number; start: number; equity: number; pnl: number; fees: number; funding: number; vol: number; maker: number; trades: number; oiDays: number; points: number; fa: number; sa: number; losers: number }
export function rollup(rows: LedgerRow[], key: (r: LedgerRow) => string) {
  const m = new Map<string, Group>();
  for (const r of rows) {
    const g = m.get(key(r)) ?? { n: 0, start: 0, equity: 0, pnl: 0, fees: 0, funding: 0, vol: 0, maker: 0, trades: 0, oiDays: 0, points: 0, fa: 0, sa: 0, losers: 0 };
    g.n++; g.start += r.startUsd; g.equity += r.equityUsd; g.pnl += r.pnlUsd; g.fees += r.feesUsd; g.funding += r.fundingUsd;
    g.vol += r.volumeUsd; g.maker += ((r.makerPct ?? 0) / 100) * r.volumeUsd; g.trades += r.trades; g.oiDays += r.oiDays ?? 0;
    g.points += r.points ?? 0; g.fa += r.faLegs; g.sa += r.saLegs; g.losers += r.pnlUsd < 0 ? 1 : 0;
    m.set(key(r), g);
  }
  return [...m.entries()].sort((x, y) => y[1].pnl / y[1].start - x[1].pnl / x[1].start);
}

const f = (x: number | null | undefined, d = 2) => (x === null || x === undefined || !Number.isFinite(x) ? "-" : x.toFixed(d));
const money = (x: number | null | undefined) => f(x, 2);

export function renderMd(rows: LedgerRow[], meta: { source: string; hours: number | null; generatedAt: Date }) {
  const tot = rollup(rows, () => "all")[0]?.[1];
  const out: string[] = [
    `# Desk ledger: ${rows.length} accounts`,
    "",
    `Generated ${meta.generatedAt.toISOString()} from ${meta.source}.${meta.hours ? ` OI window ${meta.hours.toFixed(1)} h.` : " No OI samples (pass --samples paper.jsonl for avg OI and OI $-days)."}`,
    "Cost = -(PnL after fees and funding); negative cost = made money. Points are what's been entered with points:add / the dashboard.",
    "",
  ];
  if (tot) {
    out.push("## Totals", "", "| accounts | start $ | equity $ | PnL $ | fees $ | funding $ | volume $ | maker % | trades | FA legs | SA legs | points | cost/point | cost per $1M vol | losing accounts |", "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
    out.push(`| ${tot.n} | ${money(tot.start)} | ${money(tot.equity)} | ${money(tot.pnl)} | ${money(tot.fees)} | ${money(tot.funding)} | ${f(tot.vol, 0)} | ${tot.vol ? f((tot.maker / tot.vol) * 100, 0) : "-"} | ${tot.trades} | ${tot.fa} | ${tot.sa} | ${f(tot.points, 0)} | ${tot.points ? money(-tot.pnl / tot.points) : "-"} | ${tot.vol ? f((-tot.pnl / tot.vol) * 1e6, 0) : "-"} | ${tot.losers} |`, "");
  }
  const groupTable = (title: string, key: (r: LedgerRow) => string, only: LedgerRow[] = rows) => {
    out.push(`## ${title}`, "", "| | accts | start $ | equity $ | PnL $ | PnL % | fees $ | funding $ | volume $ | maker % | trades | FA legs | SA legs | OI $-days | points | cost/point | cost per $1M vol | losing |", "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
    for (const [k, g] of rollup(only, key))
      out.push(`| ${k} | ${g.n} | ${money(g.start)} | ${money(g.equity)} | ${money(g.pnl)} | ${f((g.pnl / g.start) * 100, 1)} | ${money(g.fees)} | ${money(g.funding)} | ${f(g.vol, 0)} | ${g.vol ? f((g.maker / g.vol) * 100, 0) : "-"} | ${g.trades} | ${g.fa} | ${g.sa} | ${f(g.oiDays, 2)} | ${f(g.points, 0)} | ${g.points ? money(-g.pnl / g.points) : "-"} | ${g.vol ? f((-g.pnl / g.vol) * 1e6, 0) : "-"} | ${g.losers} |`);
    out.push("");
  };
  groupTable("By suite", (r) => r.suite);
  groupTable("By strategy", (r) => r.strategy);
  groupTable("By wallet", (r) => r.wallet);
  groupTable("By venue", (r) => r.venue);
  const fsvo = rows.filter((r) => r.strategy === "fsvo");
  groupTable("FSVO by entry timeframe", (r) => r.setup.split(" ")[1] ?? "?", fsvo);
  groupTable("FSVO: with vs without a trend gate", (r) => (r.setup.includes(" while ") ? "trend-gated (e.g. 5m while 15m)" : "no trend gate"), fsvo);
  out.push("## Every account (best PnL % first)", "",
    "| wallet | venue | account | strategy / setup | status | start $ | equity $ | PnL $ | PnL % | realized $ | unrealized $ | fees $ | funding $ | volume $ | maker % | trades | FA legs | SA legs | HV legs | open pos | avg OI $ | OI $-days | points | cost/point | cost per $1M vol | cost per $1k OI-day | coins |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  for (const r of [...rows].sort((a, b) => b.pnlPct - a.pnlPct))
    out.push(`| ${r.wallet} | ${r.venue} | ${r.id} | ${r.setup} | ${r.status} | ${money(r.startUsd)} | ${money(r.equityUsd)} | ${money(r.pnlUsd)} | ${f(r.pnlPct, 1)} | ${money(r.realizedUsd)} | ${money(r.unrealizedUsd)} | ${money(r.feesUsd)} | ${money(r.fundingUsd)} | ${f(r.volumeUsd, 0)} | ${f(r.makerPct, 0)} | ${r.trades} | ${r.faLegs} | ${r.saLegs} | ${r.hvLegs} | ${r.openPositions} | ${f(r.avgOiUsd, 0)} | ${f(r.oiDays, 2)} | ${f(r.points, 0)} | ${money(r.costPerPoint)} | ${f(r.costPer1mVol, 0)} | ${money(r.costPer1kOiDay)} | ${r.symbols} |`);
  return out.join("\n") + "\n";
}

export function renderCsv(rows: LedgerRow[]) {
  const cols: (keyof LedgerRow)[] = ["wallet", "venue", "id", "suite", "strategy", "setup", "status", "startUsd", "equityUsd", "pnlUsd", "pnlPct", "realizedUsd", "unrealizedUsd", "feesUsd", "fundingUsd", "volumeUsd", "makerPct", "trades", "faLegs", "saLegs", "hvLegs", "didFundingArb", "didSpreadArb", "didHedgedVolume", "openPositions", "avgOiUsd", "oiDays", "points", "costPerPoint", "costPer1mVol", "costPer1kOiDay", "symbols"];
  const esc = (v: unknown) => { const s = v === null || v === undefined ? "" : typeof v === "number" ? (Number.isFinite(v) ? String(Math.round(v * 1e4) / 1e4) : "") : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n") + "\n";
}

/** Streams fills.jsonl and audit.jsonl (they get big) into per-account activity. */
async function readActivity(dir: string) {
  const m = new Map<string, Activity>();
  const get = (id: string) => { let a = m.get(id); if (!a) m.set(id, (a = { trades: 0, symbols: new Set(), faOpens: 0, saOpens: 0 })); return a; };
  const lines = async (file: string, fn: (o: Record<string, unknown>) => void) => {
    const p = join(dir, file);
    if (!existsSync(p)) return;
    for await (const l of createInterface({ input: createReadStream(p) })) if (l) { try { fn(JSON.parse(l)); } catch { /* torn last line while the worker writes */ } }
  };
  await lines("fills.jsonl", (o) => {
    const a = get(String(o.accountId)); a.trades++; a.symbols.add(String(o.symbol));
    const ts = Number(o.ts); if (ts) { a.firstTs = Math.min(a.firstTs ?? ts, ts); a.lastTs = Math.max(a.lastTs ?? 0, ts); }
  });
  await lines("audit.jsonl", (o) => {
    if (!String(o.reason ?? "").startsWith("open")) return;
    if (o.strategy === "funding_arb") get(String(o.accountId)).faOpens++;
    if (o.strategy === "spread_arb") get(String(o.accountId)).saOpens++;
    if (o.strategy === "hedged_volume") { const a = get(String(o.accountId)); a.hvOpens = (a.hvOpens ?? 0) + 1; }
  });
  return m;
}

async function loadAccounts(dir: string, url?: string): Promise<{ accounts: SnapAccount[]; source: string }> {
  if (url) {
    try {
      const s = (await (await fetch(`${url}/api/state`, { signal: AbortSignal.timeout(10_000) })).json()) as { accounts: SnapAccount[] };
      return { accounts: s.accounts, source: `live worker ${url}` };
    } catch (e) {
      console.error(`worker at ${url} not reachable (${(e as Error).message}); using ${dir} files, open positions not marked`);
    }
  }
  const accts = JSON.parse(readFileSync(join(dir, "accounts.json"), "utf8")) as (Omit<SnapAccount, "equityUsd"> & { enabled?: boolean })[];
  const ledgerPath = join(dir, "ledger.json");
  const ledger = existsSync(ledgerPath) ? (JSON.parse(readFileSync(ledgerPath, "utf8")) as Record<string, { positions: Record<string, { sizeBase: number }>; realizedPnlUsd: number; feesUsd: number; fundingUsd: number; volumeUsd: number; makerVolumeUsd: number }>) : {};
  return {
    source: `${dir} files (worker offline: equity excludes unrealized PnL on open positions)`,
    accounts: accts.map((a) => {
      const b = ledger[a.id] ?? { positions: {}, realizedPnlUsd: 0, feesUsd: 0, fundingUsd: 0, volumeUsd: 0, makerVolumeUsd: 0 };
      const net = b.realizedPnlUsd + b.fundingUsd - b.feesUsd;
      return { ...a, active: a.enabled !== false, equityUsd: a.capitalUsd + net, realizedPnlUsd: b.realizedPnlUsd, unrealizedPnlUsd: 0, feesUsd: b.feesUsd, fundingUsd: b.fundingUsd,
        volumeUsd: b.volumeUsd, makerVolumeUsd: b.makerVolumeUsd, notionalUsd: 0, positions: Object.entries(b.positions).map(([symbol, p]) => ({ symbol, sizeBase: p.sizeBase })) };
    }),
  };
}

async function main() {
  const arg = (k: string, d?: string) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : d; };
  const dir = process.env.DATA_DIR ?? "./data";
  const { accounts, source } = await loadAccounts(dir, arg("url", "http://localhost:8788"));
  const activity = await readActivity(dir);
  const pointsPath = join(dir, "points.jsonl");
  const points = existsSync(pointsPath) ? readFileSync(pointsPath, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as PointsRow) : [];
  const samplesPath = arg("samples", join(dir, "paper.jsonl"))!;
  const samples = existsSync(samplesPath) ? readFileSync(samplesPath, "utf8").split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l) as SampleRow]; } catch { return []; } }) : [];
  const rows = buildLedger(accounts, activity, points, samples);
  const md = renderMd(rows, { source, hours: samples.length > 1 ? oiHours(samples).hours : null, generatedAt: new Date() });
  const mdOut = arg("md", join(dir, "desk_accounts.md"))!, csvOut = arg("csv", join(dir, "desk_accounts.csv"))!;
  for (const p of [mdOut, csvOut]) mkdirSync(dirname(p), { recursive: true });
  writeFileSync(mdOut, md);
  writeFileSync(csvOut, renderCsv(rows));
  console.log(md.split("## By wallet")[0]);
  console.log(`wrote ${mdOut} and ${csvOut}`);
}

if (process.argv[1]?.endsWith("deskAccounts.ts")) void main();
