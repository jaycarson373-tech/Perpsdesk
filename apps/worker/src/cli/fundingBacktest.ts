/**
 * Funding-arb backtest: replays real venue funding history hour by hour through the SAME pair-picking rules the desk
 * uses (scanFundingArb + classify), opens / holds / exits pairs like the engine, and reports return on capital.
 *
 *   npx tsx src/cli/fundingBacktest.ts [--days 7] [--capital 1500] [--pairs 5] [--lev 3] [--grid] [--md out.md] [--cache data.json]
 *
 * Each hour is scanned ONCE with permissive gates; every grid setting then applies its own thresholds to those cached
 * opportunities (same gates as classify()), so a 160-setting grid costs about the same as one run.
 *
 * Simplifications, all stated in the report: marks, OI and volume are today's (for the price-gap / liquidity gates);
 * execution cost is today's book at leg size; basis P&L between legs is ignored (hedged, mean-reverting); venues with
 * no public funding history (TxFlow, Imperial) can't be replayed and are left out.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { CONFIG, VENUES } from "../config.js";
import type { MarketSnapshot } from "../types.js";
import { loadVenues } from "../venues/index.js";
import { FundingHistory } from "../strategies/fundingHistory.js";
import { scanFundingArb, type FundingArbOpportunity } from "../strategies/fundingArb.js";
import { execCost, type ExecCost } from "../strategies/execCost.js";

const argv = process.argv.slice(2);
const arg = (k: string, d?: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const flag = (k: string) => argv.includes(`--${k}`);
const DAYS = Number(arg("days", "7")), CAPITAL = Number(arg("capital", "1500")), PAIRS = Number(arg("pairs", "5")), LEV = Number(arg("lev", "3"));
const H = 3_600_000;

type Rows = Map<string, { ts: number; hourly: number }[]>; // `${venue}:${symbol}` -> oldest first

async function pool<T>(jobs: (() => Promise<T>)[], n = 6): Promise<T[]> {
  const out: T[] = []; let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < jobs.length) { const j = i++; out[j] = await jobs[j](); } }));
  return out;
}

type Data = { legs: MarketSnapshot[]; rows: Rows; costs: Map<string, ExecCost> };

async function loadCached(): Promise<Data> {
  const f = arg("cache");
  if (f && existsSync(f)) {
    const j = JSON.parse(readFileSync(f, "utf8")) as { legs: MarketSnapshot[]; rows: [string, { ts: number; hourly: number }[]][]; costs: [string, ExecCost][] };
    console.error(`cache ${f}: ${j.legs.length} legs`);
    return { legs: j.legs, rows: new Map(j.rows), costs: new Map(j.costs) };
  }
  const d = await load();
  if (f) writeFileSync(f, JSON.stringify({ legs: d.legs, rows: [...d.rows], costs: [...d.costs] }));
  return d;
}

async function load(): Promise<Data> {
  const venues = loadVenues().filter((v) => v.fetchFundingHistory && VENUES[v.id]?.enabled);
  const markets = (await Promise.all(venues.map((v) => v.fetchMarkets().catch((e) => { console.error(v.id, String(e).slice(0, 80)); return [] as MarketSnapshot[]; })))).flat();
  // Candidates: symbols with at least two venues that clear a loose liquidity bar (the grid tightens it).
  const liquid = markets.filter((m) => (m.openInterestUsd ?? 0) >= 100_000);
  const count = new Map<string, number>();
  for (const m of liquid) count.set(m.symbol, (count.get(m.symbol) ?? 0) + 1);
  const legs = liquid.filter((m) => (count.get(m.symbol) ?? 0) >= 2);
  console.error(`venues ${venues.map((v) => v.id).join(",")} | candidate legs ${legs.length} on ${new Set(legs.map((m) => m.symbol)).size} symbols`);
  const byId = new Map(venues.map((v) => [v.id, v]));
  const rows: Rows = new Map();
  const costs = new Map<string, ExecCost>();
  await pool(legs.map((m) => async () => {
    const v = byId.get(m.venue)!;
    const k = `${m.venue}:${m.symbol}`;
    try { rows.set(k, (await v.fetchFundingHistory!(m.symbol, (DAYS + 7) * 24)).filter((r) => Number.isFinite(r.hourly)).sort((a, b) => a.ts - b.ts)); } catch { /* no history for this leg */ }
    try { const c = execCost(await v.fetchBook(m.symbol), CONFIG.fundingArb.legNotionalUsd); if (c) costs.set(k, c); } catch { /* no book */ }
  }));
  for (const v of venues) (v as { close?: () => void }).close?.();
  return { legs: legs.filter((m) => rows.get(`${m.venue}:${m.symbol}`)?.length), rows, costs };
}

interface Pair { key: string; symbol: string; short: string; long: string; notional: number; openedAt: number; negSince?: number; funding: number; cost: number }
interface Result { pnl: number; funding: number; costs: number; trades: number; apr: number; maxOpen: number; closed: Pair[]; open: Pair[] }
type Opp = Pick<FundingArbOpportunity, "symbol" | "shortVenue" | "longVenue" | "netApr" | "breakevenHours" | "minOiUsd" | "historyHours" | "realized7dHourly" | "feeCostFrac" | "execCostFrac" | "flags">;
interface Hour { t: number; rates: Map<string, number>; opps: Opp[] } // opps: passed every gate that isn't a grid setting, best netApr first

/** One pass over the window: replays history and scans each hour with the grid-able gates wide open. */
function precompute(data: Data, end: number): Hour[] {
  const F = CONFIG.fundingArb as Record<string, unknown>;
  const saved = { ...F };
  Object.assign(F, { minLegOiUsd: 0, minHistoryHours: 0, maxBreakevenHours: 1e9, minNetApr: -1e9 });
  const start = end - DAYS * 24 * H;
  const h = new FundingHistory();
  const ptr = new Map<string, number>();
  const rateAt = new Map<string, number>();
  const step = (t: number) => {
    for (const [k, rs] of data.rows) {
      let i = ptr.get(k) ?? 0;
      while (i < rs.length && rs[i].ts <= t) { const [v, sym] = k.split(":"); h.record(v, sym, rs[i].hourly, rs[i].ts); rateAt.set(k, rs[i].hourly); i++; }
      ptr.set(k, i);
    }
  };
  step(start); // warm-up: history before the window feeds the 24h / 7d realized ranking from the first hour
  const hours: Hour[] = [];
  for (let t = start; t <= end; t += H) {
    step(t);
    const markets: MarketSnapshot[] = data.legs.flatMap((m) => {
      const r = rateAt.get(`${m.venue}:${m.symbol}`);
      return r === undefined ? [] : [{ ...m, fundingHourly: r, ts: t, nextFundingTs: undefined, marketOpen: true }];
    });
    const opps = scanFundingArb(markets, { history: h, costs: data.costs, now: t })
      .filter((o) => o.mode !== null) // dead / price gap / closed / underlying closed / thin book / bad basis
      .map(({ symbol, shortVenue, longVenue, netApr, breakevenHours, minOiUsd, historyHours, realized7dHourly, feeCostFrac, execCostFrac, flags }) =>
        ({ symbol, shortVenue, longVenue, netApr, breakevenHours, minOiUsd, historyHours, realized7dHourly, feeCostFrac, execCostFrac, flags }));
    hours.push({ t, rates: new Map(rateAt), opps });
    if (hours.length % 24 === 0) console.error(`  scanned ${hours.length / 24}d`);
  }
  Object.assign(F, saved);
  return hours;
}

/** classify()'s profit gate, with the grid-able thresholds read from the current settings. */
function qualifies(o: Opp): boolean {
  const F = CONFIG.fundingArb;
  return !o.flags.some((f) => f.startsWith("low volume") || f.startsWith("snapshot spike"))
    && o.minOiUsd >= F.minLegOiUsd && o.historyHours >= F.minHistoryHours
    && (o.realized7dHourly === undefined || o.realized7dHourly > 0)
    && o.breakevenHours <= F.maxBreakevenHours && o.netApr >= F.minNetApr;
}

function run(hours: Hour[]): Result {
  const open: Pair[] = [], closed: Pair[] = [];
  let maxOpen = 0, trades = 0;
  const legNotional = (CAPITAL / PAIRS / 2) * LEV;
  const costOf = new Map<string, number>();
  for (const { t, rates, opps } of hours) {
    const ok = opps.filter(qualifies);
    const okKeys = new Set(ok.map((o) => `${o.symbol}:${o.shortVenue}:${o.longVenue}`));
    // 1. accrue the hour that just passed, then exits (same hysteresis as the engine)
    for (const p of [...open]) {
      const sp = (rates.get(`${p.short}:${p.symbol}`) ?? 0) - (rates.get(`${p.long}:${p.symbol}`) ?? 0);
      p.funding += p.notional * sp;
      if (sp < 0) p.negSince ??= t; else p.negSince = undefined;
      if (p.negSince !== undefined && t - p.negSince >= CONFIG.fundingArb.exitAfterHours * H && !okKeys.has(p.key)) {
        p.cost += (p.notional * (costOf.get(p.key) ?? 0)) / 2;
        open.splice(open.indexOf(p), 1); closed.push(p);
      }
    }
    // 2. entries: best first, one pair per symbol
    for (const o of ok) {
      if (open.length >= PAIRS) break;
      if (open.some((p) => p.symbol === o.symbol)) continue;
      const key = `${o.symbol}:${o.shortVenue}:${o.longVenue}`;
      const rt = o.feeCostFrac + o.execCostFrac; // open + close, both legs, per $ of leg notional
      costOf.set(key, rt);
      open.push({ key, symbol: o.symbol, short: o.shortVenue, long: o.longVenue, notional: legNotional, openedAt: t, funding: 0, cost: (legNotional * rt) / 2 });
      trades++;
    }
    maxOpen = Math.max(maxOpen, open.length);
  }
  for (const p of open) p.cost += (p.notional * (costOf.get(p.key) ?? 0)) / 2; // close everything at the end: no free exits
  const all = [...closed, ...open];
  const funding = all.reduce((a, p) => a + p.funding, 0), costs = all.reduce((a, p) => a + p.cost, 0);
  const pnl = funding - costs;
  return { pnl, funding, costs, trades, apr: (pnl / CAPITAL) * (365 / DAYS), maxOpen, closed, open };
}

async function main() {
  const data = await loadCached();
  const end = Math.floor(Date.now() / H) * H;
  const hours = precompute(data, end);
  const F = CONFIG.fundingArb as Record<string, unknown>;
  const base = { ...F };
  const lines: string[] = [];
  const say = (s = "") => { lines.push(s); console.log(s); };
  const fmt = (x: number, d = 2) => x.toFixed(d);
  say(`# Funding arb backtest: last ${DAYS}d, $${CAPITAL} capital, up to ${PAIRS} pairs, ${LEV}x per leg`);
  say();
  say(`Venues replayed: ${[...new Set(data.legs.map((m) => m.venue))].join(", ")} (${data.legs.length} legs, ${new Set(data.legs.map((m) => m.symbol)).size} symbols). TxFlow / Imperial have no public funding history and are left out.`);
  say("Today's marks / OI / books stand in for the past; basis P&L between legs ignored; every pair pays entry AND exit costs.");
  say();
  const r = run(hours);
  say(`## Current settings`);
  say();
  say(`PnL $${fmt(r.pnl)} = funding $${fmt(r.funding)} - costs $${fmt(r.costs)} | **APR ${fmt(r.apr * 100, 1)}%** | ${r.trades} pairs opened, max ${r.maxOpen} at once`);
  say();
  say("| pair | opened | held h | funding $ | costs $ | net $ |");
  say("|---|---|---|---|---|---|");
  for (const p of [...r.closed, ...r.open].sort((a, b) => b.funding - b.cost - (a.funding - a.cost)))
    say(`| ${p.symbol} ${p.short}/${p.long} | ${new Date(p.openedAt).toISOString().slice(5, 13)}h | ${r.open.includes(p) ? `${Math.round((end - p.openedAt) / H)}+` : "closed"} | ${fmt(p.funding)} | ${fmt(p.cost)} | ${fmt(p.funding - p.cost)} |`);
  say();

  if (flag("grid")) {
    const grid = {
      minNetApr: [0.1, 0.2, 0.4],
      minLegOiUsd: [100_000, 250_000, 1_000_000],
      exitAfterHours: [0, 2, 6],
      maxBreakevenHours: [12, 24, 48],
      minHistoryHours: [6, 12],
    };
    const keys = Object.keys(grid) as (keyof typeof grid)[];
    const combos: Record<string, number>[] = [{}];
    for (const k of keys) { const next: Record<string, number>[] = []; for (const c of combos) for (const v of grid[k]) next.push({ ...c, [k]: v }); combos.splice(0, combos.length, ...next); }
    const res = combos.map((c) => { Object.assign(F, base, c); const x = run(hours); return { c, x }; });
    Object.assign(F, base);
    res.sort((a, b) => b.x.apr - a.x.apr);
    say(`## Grid (${combos.length} settings), best first`);
    say();
    say(`| ${keys.join(" | ")} | APR | PnL $ | funding $ | costs $ | pairs |`);
    say(`|${keys.map(() => "---").join("|")}|---|---|---|---|---|`);
    for (const { c, x } of res.slice(0, 15)) say(`| ${keys.map((k) => c[k]).join(" | ")} | ${fmt(x.apr * 100, 1)}% | ${fmt(x.pnl)} | ${fmt(x.funding)} | ${fmt(x.costs)} | ${x.trades} |`);
    say();
    const worst = res[res.length - 1];
    say(`Worst: ${keys.map((k) => `${k}=${worst.c[k]}`).join(", ")} -> ${fmt(worst.x.apr * 100, 1)}%. Median: ${fmt(res[Math.floor(res.length / 2)].x.apr * 100, 1)}%.`);
  }
  const md = arg("md");
  if (md) writeFileSync(md, lines.join("\n") + "\n");
  process.exit(0);
}

void main();
