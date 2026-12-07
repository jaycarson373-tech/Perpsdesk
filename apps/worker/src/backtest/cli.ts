import { join } from "node:path";
import { CONFIG } from "../config.js";
import { loadTicks } from "../recorder/reader.js";
import { defaultMMParams } from "../strategies/marketMaker.js";
import { PESSIMISTIC, runBacktest } from "./engine.js";
import { mmStrategy, spreadArbStrategy } from "./strategies.js";
import { syntheticTicks } from "./synthetic.js";

// npm run backtest -- --strategy spread --venues hyperliquid,lighter --symbols BTC --from 2026-12-07 --to 2026-12-08 --latency 150
// npm run backtest -- --strategy mm --venues pacifica --symbols SOL --half-spread 4
// Add --synthetic to run on generated data (no recordings needed).
// Add --json to print the report object as JSON (paste it into the dashboard's Backtests page).
const arg = (k: string, d?: string) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : d; };
const has = (k: string) => process.argv.includes(`--${k}`);

const strategyName = arg("strategy", "spread")!;
const venues = arg("venues", "hyperliquid,lighter")!.split(",");
const symbols = arg("symbols", "BTC")!.split(",").map((s) => s.toUpperCase());
const from = arg("from") ? Date.parse(arg("from")!) : 0;
const to = arg("to") ? Date.parse(arg("to")!) : Infinity;
const params = { ...PESSIMISTIC, latencyMs: Number(arg("latency", String(PESSIMISTIC.latencyMs))), legFailProb: Number(arg("leg-fail", String(PESSIMISTIC.legFailProb))) };

const ticks = has("synthetic")
  ? syntheticTicks({ venues, symbol: symbols[0], minutes: Number(arg("minutes", "120")), startPx: 100 })
  : loadTicks(join(CONFIG.dataDir, "ticks"), venues, symbols, from, to);
if (!ticks.length) { console.error("No ticks found. Run the recorder first (npm run record) or pass --synthetic."); process.exit(1); }

const strategy = strategyName === "mm"
  ? (() => {
      const mid = 100;
      const p = defaultMMParams(Number(arg("quote-usd", "25")) / mid, Number(arg("max-inv-usd", "200")) / mid);
      p.halfSpreadBps = Number(arg("half-spread", String(p.halfSpreadBps)));
      return mmStrategy({ venue: venues[0], symbol: symbols[0], requoteMs: Number(arg("requote-ms", "1000")), params: p });
    })()
  : spreadArbStrategy({ symbols, venues, notionalUsd: Number(arg("notional", "100")), minNetBps: Number(arg("min-net-bps", "2")), closeBps: Number(arg("close-bps", "1")), cooldownMs: Number(arg("cooldown-ms", "5000")) });

const r = runBacktest(ticks, strategy, params);
if (has("json")) {
  // stdout carries only the JSON so it can be piped: npm run -s backtest -- ... --json > report.json
  console.log(JSON.stringify({ ...r, args: { strategy: strategyName, venues, symbols, synthetic: has("synthetic") } }, null, 2));
  process.exit(0);
}
const usd = (n: number) => `$${n.toFixed(2)}`;
console.log(`
${r.strategy}  |  ${new Date(r.from).toISOString()} -> ${new Date(r.to).toISOString()}  |  ${r.ticks} ticks
latency ${r.params.latencyMs}ms  extra slip ${r.params.extraSlipBps}bps  leg fail ${(r.params.legFailProb * 100).toFixed(1)}%  maker queue ${r.params.makerQueueShare}
PnL ${usd(r.pnlUsd)}   fees ${usd(r.feesUsd)}   max DD ${usd(r.maxDrawdownUsd)}
volume ${usd(r.volumeUsd)}  ${Object.entries(r.volumeByVenue).map(([v, n]) => `${v} ${usd(n)}`).join("  ")}
cost per $1M volume: ${usd(r.costPer1mVolumeUsd)}  (negative = it pays you)
orders ${r.orders}  fills ${r.fills}  maker fills ${r.makerFills}  failed legs ${r.failedLegs}
`);
