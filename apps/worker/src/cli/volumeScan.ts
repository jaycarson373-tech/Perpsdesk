import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { loadVenues } from "../venues/index.js";
import { execCost, type ExecCost } from "../strategies/execCost.js";
import { bestPerPair, scanHedgedVolume, type HedgedVolumeOpp } from "../strategies/hedgedVolume.js";
import type { MarketSnapshot, OrderBook } from "../types.js";

/**
 * Cheapest volume on the desk, from live books: every coin listed on 2+ venues, every venue pair, taker and
 * maker-taker, ranked by cost per $1M of hedged volume. Public data only, nothing is traded.
 *   MOCK=false tsx src/cli/volumeScan.ts [--leg 150] [--hold 1] [--symbols 30] [--venues a,b,c] [--md out.md]
 */
const arg = (k: string, d?: string) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : d; };
const leg = Number(arg("leg", "150"));
const hold = Number(arg("hold", "1"));
const nSym = Number(arg("symbols", "30"));
const only = arg("venues") ? new Set(arg("venues")!.split(",")) : undefined;

async function pool<T>(jobs: (() => Promise<T>)[], n: number): Promise<T[]> {
  const out: T[] = []; let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < jobs.length) { const j = jobs[i++]; try { out.push(await j()); } catch { /* skip */ } } }));
  return out;
}

async function main() {
  const venues = loadVenues().filter((v) => !only || only.has(v.id));
  const markets: MarketSnapshot[] = [];
  const errs: string[] = [];
  await Promise.all(venues.map(async (v) => { try { markets.push(...(await v.fetchMarkets())); } catch (e) { errs.push(`${v.id}: ${(e as Error).message.slice(0, 80)}`); } }));
  // Coins on 2+ venues, most liquid first (by their second-best venue's volume, so one big venue doesn't carry it).
  const bySym = new Map<string, MarketSnapshot[]>();
  for (const m of markets) (bySym.get(m.symbol) ?? bySym.set(m.symbol, []).get(m.symbol)!).push(m);
  const ranked = [...bySym.entries()].filter(([, ms]) => new Set(ms.map((m) => m.venue)).size >= 2)
    .map(([s, ms]) => ({ s, v2: ms.map((m) => m.volume24hUsd ?? 0).sort((a, b) => b - a)[1] }))
    .sort((a, b) => b.v2 - a.v2).slice(0, nSym).map((x) => x.s);
  const want = new Set(ranked);
  const books = await pool<OrderBook>(markets.filter((m) => want.has(m.symbol)).map((m) => () => venues.find((v) => v.id === m.venue)!.fetchBook(m.symbol)), 12);
  const costs = new Map<string, ExecCost>();
  for (const b of books) { const c = execCost(b, leg); if (c) costs.set(`${b.venue}:${b.symbol}`, c); }
  const opps = scanHedgedVolume(markets.filter((m) => want.has(m.symbol)), { costs, holdHours: hold, legUsd: leg });
  const best = bestPerPair(opps).filter((o) => o.ok);

  const f = (x: number, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : "-");
  const row = (o: HedgedVolumeOpp) => `| ${o.symbol}${o.rwa ? " (RWA)" : ""} | long ${o.longVenue} / short ${o.shortVenue} | ${o.style}${o.makerLeg ? ` (maker ${o.makerLeg})` : ""} | **${f(o.costPer1m, 0)}** | ${f(o.feeBps, 2)} | ${f(o.spreadBps, 2)} | ${f(o.fundingBps, 2)} | ${f(o.basisBps, 1)} | ${Math.round(o.minVolume24hUsd / 1e6)}M | ${Math.round(o.minDepthUsd / 1e3)}k |`;
  const head = "| coin | pair | style | $ per $1M | fees bp | spread bp | funding bp | basis bp | min 24h vol | min depth |\n|---|---|---|---|---|---|---|---|---|---|";
  const byPair = new Map<string, HedgedVolumeOpp>();
  for (const o of best) { const k = [o.longVenue, o.shortVenue].sort().join(" + "); if (!byPair.has(k)) byPair.set(k, o); }
  const lines = [
    `# Cheapest hedged volume, live books ${new Date().toISOString()}`,
    "",
    `Leg $${leg}, hold ${hold}h. Desk volume per round trip = 4 x leg. Cost = fees on 4 fills + spreads crossed - funding collected. Negative = paid to trade.`,
    `${markets.length} markets on ${venues.length} venues; ${ranked.length} coins on 2+ venues checked; ${best.length} tradeable pairs.${errs.length ? ` Venue errors: ${errs.join("; ")}` : ""}`,
    "Caveats: maker-taker assumes the resting leg fills at the touch with no adverse move (real fill rate < 100%); fees are base tier from config.",
    "",
    "## Top 40 (cheapest first)", "", head, ...best.slice(0, 40).map(row), "",
    "## Best coin per venue pair", "", head, ...[...byPair.values()].sort((a, b) => a.costPer1m - b.costPer1m).map(row), "",
    "## RWA / stock pairs (Robinhood-chain style)", "", head, ...best.filter((o) => o.rwa).slice(0, 20).map(row), "",
    "## Taker-only (no fill risk)", "", head, ...best.filter((o) => o.style === "taker").slice(0, 20).map(row), "",
  ];
  const md = lines.join("\n");
  console.log(md);
  const out = arg("md");
  if (out) { mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, md + "\n"); }
}

void main();
