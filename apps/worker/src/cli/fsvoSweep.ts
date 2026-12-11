/**
 * FSVO sweep: backtests a large grid of FSVO setups on Hyperliquid candle history and ranks them out of sample.
 *
 *   npx tsx src/cli/fsvoSweep.ts [--coins BTC,ETH,SOL,HYPE,XRP,DOGE] [--fee-bps 4] [--cache candles.json] [--md out.md]
 *
 * Grid (every combination): timeframe x dot/line colour x FSVZO length/harmonics x higher-timeframe filter x trailing
 * stop x confirm bars x long-short / long-only.
 *
 * How a setup trades: the FSVZO signal on each CLOSED bar sets the position for the next bar (no look-ahead). Flips pay
 * the per-side cost twice. Trailing stops trigger intrabar off the bar's high/low; after a stop the setup stays flat
 * until the signal changes. The higher-timeframe filter uses only HTF bars that had closed by then.
 *
 * Walk-forward: the first 60% of each series picks, the last 40% is the test. A setup only counts if it makes money in
 * BOTH halves on average across coins; the ranking is by the test half. Returns are unlevered, per 30 days.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { DOT, fsvzo, type Candle, type FsvzoParams, DEFAULT_PARAMS } from "../fsvo/fsvzo.js";
import { postJson } from "../venues/http.js";

const argv = process.argv.slice(2);
const arg = (k: string, d?: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const COINS = (arg("coins", "BTC,ETH,SOL,HYPE,XRP,DOGE") as string).split(",");
const FEE = Number(arg("fee-bps", "4")) / 1e4; // per side: maker-ish fill with some misses + slippage
const ALL_TFS = ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "3h", "4h"] as const;
type Tf = (typeof ALL_TFS)[number];
const TFS = (arg("tfs", ALL_TFS.join(",")) as string).split(",") as Tf[];
const TF_MS: Record<Tf, number> = { "1m": 6e4, "3m": 18e4, "5m": 3e5, "15m": 9e5, "30m": 18e5, "1h": 36e5, "2h": 72e5, "3h": 108e5, "4h": 144e5 };
/** Hyperliquid has no 3h candles: build them from 1h, aligned to 00/03/06.. UTC, complete buckets only. */
function aggregate(bars: Bar[], tfMs: number): Bar[] {
  const out: Bar[] = [];
  let cur: Bar | undefined, n = 0, per = 0;
  for (const b of bars) {
    const start = Math.floor(b.t / tfMs) * tfMs;
    if (!cur || cur.t !== start) {
      if (cur && n === per) out.push(cur);
      per = Math.round(tfMs / (b.closeTs + 1 - b.t));
      cur = { t: start, closeTs: start + tfMs - 1, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume };
      n = 1;
    } else {
      cur.high = Math.max(cur.high, b.high); cur.low = Math.min(cur.low, b.low); cur.close = b.close; cur.volume += b.volume; n++;
    }
  }
  if (cur && n === per) out.push(cur);
  return out;
}
const TRAIN = 0.6;

type Bar = Candle & { t: number; closeTs: number };
type Series = Record<string, Record<string, Bar[]>>; // coin -> tf -> bars

async function fetchBars(coin: string, tf: Tf): Promise<Bar[]> {
  const end = Date.now();
  const rows = await postJson<{ t: number; T: number; o: string; h: string; l: string; c: string; v: string }[]>(
    "https://api.hyperliquid.xyz/info", { type: "candleSnapshot", req: { coin, interval: tf, startTime: end - 5000 * TF_MS[tf], endTime: end } });
  // Drop the still-open last bar.
  return rows.filter((r) => r.T < end).map((r) => ({ t: r.t, closeTs: r.T, open: +r.o, high: +r.h, low: +r.l, close: +r.c, volume: +r.v }));
}

async function loadSeries(): Promise<Series> {
  const cache = arg("cache");
  if (cache && existsSync(cache)) return JSON.parse(readFileSync(cache, "utf8"));
  const s: Series = {};
  for (const coin of COINS) {
    s[coin] = {};
    for (const tf of ALL_TFS) {
      if (tf === "3h") continue;
      try { s[coin][tf] = await fetchBars(coin, tf); } catch (e) { console.error(`${coin} ${tf}: ${e}`); s[coin][tf] = []; }
    }
    s[coin]["3h"] = aggregate(s[coin]["1h"] ?? [], TF_MS["3h"]);
    console.error(`${coin}: ${ALL_TFS.map((tf) => `${tf} ${s[coin][tf].length}`).join(", ")}`);
  }
  if (cache) writeFileSync(cache, JSON.stringify(s));
  return s;
}

type Colour = "dot" | "line";
const signalOf = (state: string, rising: boolean, osc: number, colour: Colour): number => {
  if (Number.isNaN(osc)) return 0;
  if (colour === "line") return rising ? 1 : -1;
  const d = DOT[state as keyof typeof DOT];
  return d === "green" ? 1 : d === "red" ? -1 : 0;
};

/** Signal per bar for one coin+tf+params+colour, memoised. */
const sigCache = new Map<string, Int8Array>();
function signals(bars: Bar[], key: string, p: FsvzoParams, colour: Colour): Int8Array {
  const k = `${key}|${p.length}|${p.harmonics}|${colour}`;
  const hit = sigCache.get(k);
  if (hit) return hit;
  const rows = fsvzo(bars, p);
  const out = new Int8Array(bars.length);
  rows.forEach((r, i) => { out[i] = signalOf(r.state, r.rising, r.fsvzo, colour); });
  sigCache.set(k, out);
  return out;
}

/** For each LTF bar, the HTF signal from the latest HTF bar closed by then. */
function alignHtf(ltf: Bar[], htf: Bar[], hsig: Int8Array): Int8Array {
  const out = new Int8Array(ltf.length);
  let j = -1;
  for (let i = 0; i < ltf.length; i++) {
    while (j + 1 < htf.length && htf[j + 1].closeTs <= ltf[i].closeTs) j++;
    out[i] = j >= 0 ? hsig[j] : 0;
  }
  return out;
}

interface Setup { tf: Tf; colour: Colour; length: number; harmonics: number; htf?: Tf; stopPct?: number; confirm: number; longOnly: boolean }
interface Result { ret: number; trades: number; maxDd: number; days: number }

/** Simulates bars [from, to). Returns unlevered return (sum of per-bar returns, fees included), trades, max drawdown. */
function simulate(bars: Bar[], sig: Int8Array, htfSig: Int8Array | undefined, s: Setup, from: number, to: number): Result {
  let pos = 0, entry = 0, best = 0, stoppedDir = 0, pending = 0, pendCount = 0;
  let eq = 0, peak = 0, maxDd = 0, trades = 0;
  for (let i = Math.max(from, 1); i < to; i++) {
    // Decide the position for bar i from the signal on bar i-1 (closed).
    let dir = sig[i - 1];
    if (s.longOnly && dir < 0) dir = 0;
    if (htfSig && dir !== 0 && htfSig[i - 1] !== dir) dir = 0;
    if (stoppedDir !== 0 && dir !== stoppedDir) stoppedDir = 0;
    if (stoppedDir !== 0 && dir === stoppedDir) dir = 0;
    // Confirm: a new direction must hold for `confirm` closed bars before we act on it.
    if (dir !== pending) { pending = dir; pendCount = 1; } else pendCount++;
    const target = pendCount >= s.confirm ? pending : pos;
    const b = bars[i];
    if (target !== pos) {
      eq -= FEE * Math.abs(target - pos); // a flip pays two sides
      if (target !== 0) trades++;
      pos = target; entry = b.open; best = b.open;
    }
    if (pos !== 0) {
      let exitPx: number | undefined;
      if (s.stopPct) {
        // Trailing stop off the best price so far (checked against this bar's adverse extreme before updating best).
        const stop = pos > 0 ? best * (1 - s.stopPct / 100) : best * (1 + s.stopPct / 100);
        if (pos > 0 ? b.low <= stop : b.high >= stop) exitPx = Math.min(stop, b.open) * (pos > 0 ? 1 : 0) + Math.max(stop, b.open) * (pos < 0 ? 1 : 0);
        else best = pos > 0 ? Math.max(best, b.high) : Math.min(best, b.low);
      }
      const prev = i === Math.max(from, 1) || entry === b.open ? b.open : bars[i - 1].close;
      const px = exitPx ?? b.close;
      eq += pos * (px - prev) / prev;
      if (exitPx !== undefined) { eq -= FEE; stoppedDir = pos; pos = 0; pending = 0; pendCount = 0; }
    }
    peak = Math.max(peak, eq);
    maxDd = Math.max(maxDd, peak - eq);
  }
  const days = ((bars[to - 1]?.closeTs ?? 0) - (bars[from]?.t ?? 0)) / 864e5;
  return { ret: eq, trades, maxDd, days };
}

function setups(): Setup[] {
  const out: Setup[] = [];
  for (const tf of TFS)
    for (const colour of ["dot", "line"] as Colour[])
      for (const [length, harmonics] of [[14, 4], [10, 4], [21, 4], [14, 6], [10, 6], [21, 6]])
        for (const htf of [undefined, ...ALL_TFS] as (Tf | undefined)[]) {
          if (htf && TF_MS[htf] <= TF_MS[tf]) continue;
          for (const stopPct of [undefined, 1, 2])
            for (const confirm of [1, 2])
              for (const longOnly of [false, true]) out.push({ tf, colour, length, harmonics, htf, stopPct, confirm, longOnly });
        }
  return out;
}

const label = (s: Setup) =>
  `${s.tf} ${s.colour} L${s.length}/H${s.harmonics}${s.htf ? ` +${s.htf}` : ""}${s.stopPct ? ` stop${s.stopPct}%` : ""}${s.confirm > 1 ? ` confirm${s.confirm}` : ""}${s.longOnly ? " long-only" : ""}`;

async function main() {
  const series = await loadSeries();
  const all = setups();
  console.error(`${all.length} setups x ${COINS.length} coins`);
  type Row = { s: Setup; train: number; test: number; testDd: number; trades: number; coinsUp: number; testDays: number; perCoin: Record<string, number> };
  const rows: Row[] = [];
  for (const s of all) {
    let train = 0, test = 0, testDd = 0, trades = 0, coinsUp = 0, n = 0, testDays = 0;
    const perCoin: Record<string, number> = {};
    for (const coin of COINS) {
      const bars = series[coin]?.[s.tf];
      if (!bars || bars.length < 300) continue;
      const p = { ...DEFAULT_PARAMS, length: s.length, harmonics: s.harmonics };
      const sig = signals(bars, `${coin}|${s.tf}`, p, s.colour);
      let hs: Int8Array | undefined;
      if (s.htf) {
        const hb = series[coin]?.[s.htf];
        if (!hb?.length) continue;
        hs = alignHtf(bars, hb, signals(hb, `${coin}|${s.htf}`, p, s.colour));
      }
      const warm = 100, cut = Math.floor(warm + (bars.length - warm) * TRAIN);
      const a = simulate(bars, sig, hs, s, warm, cut), b = simulate(bars, sig, hs, s, cut, bars.length);
      const per30 = (r: Result) => (r.days > 0 ? (r.ret / r.days) * 30 : 0);
      train += per30(a); test += per30(b); testDd += b.maxDd; trades += b.trades; n++; testDays += b.days;
      perCoin[coin] = per30(b);
      if (b.ret > 0) coinsUp++;
    }
    if (n) rows.push({ s, train: train / n, test: test / n, testDd: testDd / n, trades: trades / n, coinsUp, testDays: testDays / n, perCoin });
  }
  const pct = (x: number) => `${(x * 100).toFixed(2)}%`;
  const avg = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  const robust = rows.filter((r) => r.train > 0 && r.test > 0).sort((x, y) => y.test - x.test);
  const lines: string[] = [];
  lines.push(`# FSVO sweep (${new Date().toISOString().slice(0, 10)})`, "");
  lines.push(`${all.length} setups x ${COINS.length} coins (${COINS.join(", ")}), Hyperliquid candles (up to 5000 bars per timeframe). Cost ${(FEE * 1e4).toFixed(1)} bps per side. Unlevered return per 30 days, averaged across coins. Train = first 60% of each series, test = last 40%.`, "");
  lines.push(`**${robust.length} of ${rows.length} setups made money in both halves.**`, "");
  lines.push("Test window per timeframe (days): " + TFS.map((tf) => { const r = rows.find((x) => x.s.tf === tf); return `${tf} ${r ? r.testDays.toFixed(1) : "-"}`; }).join(", ") +
    ". Hyperliquid serves the last 5000 bars only, so 1m/3m tests cover a day or two: treat those as noise until paper confirms.", "");
  lines.push("## Top 40 (positive in train AND test, ranked by test)", "", `| setup | test /30d | train /30d | test max DD | trades (test) | coins up | ${COINS.join(" | ")} |`, `|---|---|---|---|---|---|${COINS.map(() => "---").join("|")}|`);
  for (const r of robust.slice(0, 40)) lines.push(`| ${label(r.s)} | ${pct(r.test)} | ${pct(r.train)} | ${pct(r.testDd)} | ${r.trades.toFixed(0)} | ${r.coinsUp}/${COINS.length} | ${COINS.map((c) => (r.perCoin[c] === undefined ? "-" : pct(r.perCoin[c]))).join(" | ")} |`);
  // Trend timeframe x entry timeframe: "only trade the 5m while the 15m agrees".
  const htfs = [undefined, ...ALL_TFS] as (Tf | undefined)[];
  lines.push("", "## Trend timeframe x entry timeframe (best setup that made money in both halves; avg of all setups in brackets)", "",
    `| entry \\ trend | ${htfs.map((h) => h ?? "none").join(" | ")} |`, `|---|${htfs.map(() => "---").join("|")}|`);
  for (const tf of TFS) {
    const cells = htfs.map((h) => {
      if (h && TF_MS[h] <= TF_MS[tf]) return "";
      const g = rows.filter((r) => r.s.tf === tf && r.s.htf === h);
      if (!g.length) return "-";
      const best = g.filter((r) => r.train > 0 && r.test > 0).sort((a, b) => b.test - a.test)[0];
      return `${best ? pct(best.test) : "none"} (${pct(avg(g.map((r) => r.test)))})`;
    });
    lines.push(`| ${tf} | ${cells.join(" | ")} |`);
  }
  // Every entry timeframe in depth: its best 5 setups even if nothing survived.
  lines.push("", "## Best 5 per entry timeframe (by test, any train)", "");
  for (const tf of TFS) {
    lines.push(`### ${tf}`, "", "| setup | test /30d | train /30d | test max DD | trades | coins up |", "|---|---|---|---|---|---|");
    for (const r of rows.filter((x) => x.s.tf === tf).sort((a, b) => b.test - a.test).slice(0, 5))
      lines.push(`| ${label(r.s)} | ${pct(r.test)} | ${pct(r.train)} | ${pct(r.testDd)} | ${r.trades.toFixed(0)} | ${r.coinsUp}/${COINS.length} |`);
    lines.push("");
  }
  // Knob effects: average test return over every setup with that knob value.
  const knob = (name: string, f: (s: Setup) => string) => {
    const m = new Map<string, number[]>();
    for (const r of rows) { const k = f(r.s); (m.get(k) ?? m.set(k, []).get(k)!).push(r.test); }
    lines.push("", `## By ${name} (avg test /30d over all setups)`, "", "| value | avg test | share positive |", "|---|---|---|");
    for (const [k, v] of [...m].sort((a, b) => avg(b[1]) - avg(a[1]))) lines.push(`| ${k} | ${pct(avg(v))} | ${Math.round((v.filter((x) => x > 0).length / v.length) * 100)}% |`);
  };
  knob("timeframe", (s) => s.tf);
  knob("colour", (s) => s.colour);
  knob("FSVZO length/harmonics", (s) => `L${s.length}/H${s.harmonics}`);
  knob("higher-timeframe filter", (s) => s.htf ?? "none");
  knob("trailing stop", (s) => (s.stopPct ? `${s.stopPct}%` : "none"));
  knob("confirm bars", (s) => String(s.confirm));
  knob("direction", (s) => (s.longOnly ? "long-only" : "long+short"));
  const json = arg("json");
  if (json) writeFileSync(json, JSON.stringify(rows.map((r) => ({ ...r, label: label(r.s) }))));
  const md = lines.join("\n");
  const out = arg("md");
  if (out) writeFileSync(out, md);
  console.log(md);
}

main().catch((e) => { console.error(e); process.exit(1); });
