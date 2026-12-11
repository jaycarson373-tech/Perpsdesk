import { DEFAULT_PARAMS, fsvzo, type Candle } from "./fsvzo.js";
import { hyperliquidCandles, toSignal } from "./codeSignals.js";
import type { Timeframe } from "../config.js";

/**
 * Per-account FSVO signals. The shared SignalBook has one colour and one parameter set; the 100-strategy grid needs
 * each account to run its own: entry timeframe, trend (higher-timeframe) gate, dot or line colour, FSVZO length and
 * harmonics, bars to confirm, long-only. Same rules as the backtest in cli/fsvoSweep.ts, so paper results line up
 * with the sweep:
 *  - signals come from CLOSED candles only (Hyperliquid, public);
 *  - trend gate: hold a direction only while the trend timeframe's signal agrees, flat otherwise
 *    ("only trade the 5m while the 15m is green");
 *  - confirm N: a new direction must hold for N closed bars before acting; until then keep the current direction;
 *  - long-only: short signals mean flat.
 * 3h candles don't exist on Hyperliquid: they're built from 1h (00/03/06.. UTC, complete buckets only).
 */
export interface FsvoSpec {
  tf: string;
  htf?: string;
  colour: "dot" | "line";
  length: number;
  harmonics: number;
  confirm: number;
  longOnly: boolean;
}

export const SPEC_TF_MS: Record<string, number> = {
  "1m": 60e3, "3m": 180e3, "5m": 300e3, "15m": 900e3, "30m": 1800e3, "1h": 3600e3, "2h": 7200e3, "3h": 10800e3, "4h": 14400e3,
};
const BARS = 300;

type Bar = Candle & { t: number; closeTs: number };
export type BarFetcher = (symbol: string, tf: string, bars: number) => Promise<Bar[]>;

/** Hyperliquid candles, with 3h built from 1h. */
export const specBars: BarFetcher = async (symbol, tf, bars) => {
  if (tf !== "3h") return hyperliquidCandles(symbol, tf as Timeframe, bars);
  const h = await hyperliquidCandles(symbol, "1h" as Timeframe, bars * 3 + 3);
  return aggregateBars(h, SPEC_TF_MS["3h"]);
};

export function aggregateBars(bars: Bar[], tfMs: number): Bar[] {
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

/** Last `n` signals (-1/0/1) of the closed bars, newest last. */
export function signalTail(closed: Candle[], spec: Pick<FsvoSpec, "colour" | "length" | "harmonics">, n: number): number[] {
  const rows = fsvzo(closed, { ...DEFAULT_PARAMS, length: spec.length, harmonics: spec.harmonics });
  return rows.slice(-n).map((r) => { const s = toSignal(r, spec.colour); return s === "long" ? 1 : s === "short" ? -1 : 0; });
}

/**
 * Direction for one account: -1 / 0 / 1, given its current position direction (for confirm's "keep what you have").
 * `entry` and `trend` are the latest closed-bar signal tails.
 */
export function specDirection(entryTail: number[], trendNow: number | undefined, spec: Pick<FsvoSpec, "confirm" | "longOnly" | "htf">, curDir: number): number {
  const n = Math.max(1, spec.confirm);
  if (entryTail.length < n) return 0;
  const last = entryTail.slice(-n);
  let dir = last.every((x) => x === last[0]) ? last[0] : curDir;
  if (spec.longOnly && dir < 0) dir = 0;
  if (spec.htf && dir !== 0 && trendNow !== dir) dir = 0;
  return dir;
}

export class SpecSignals {
  private cache = new Map<string, { bars: Bar[]; barClose: number }>();
  private memo = new Map<string, number[]>();
  constructor(private fetch: BarFetcher = specBars, private log: (m: string) => void = () => {}) {}

  /** Fetches every symbol x timeframe pair whose candle closed since the last fetch. */
  async refresh(pairs: { symbol: string; tf: string }[], now = Date.now()) {
    const seen = new Set<string>();
    await Promise.all(pairs.map(async ({ symbol, tf }) => {
      const key = `${symbol}:${tf}`;
      if (seen.has(key) || !SPEC_TF_MS[tf]) return;
      seen.add(key);
      const barClose = Math.floor(now / SPEC_TF_MS[tf]) * SPEC_TF_MS[tf];
      if ((this.cache.get(key)?.barClose ?? 0) >= barClose) return;
      try {
        const bars = (await this.fetch(symbol, tf, BARS)).filter((b) => b.closeTs < now);
        if (bars.length >= 60) this.cache.set(key, { bars, barClose });
      } catch (e) {
        this.log(`FSVO ${key} candles failed: ${String(e).slice(0, 120)}`);
      }
    }));
  }

  private tail(symbol: string, tf: string, spec: Pick<FsvoSpec, "colour" | "length" | "harmonics">, n: number): number[] | undefined {
    const c = this.cache.get(`${symbol}:${tf}`);
    if (!c) return undefined;
    const key = `${symbol}:${tf}:${c.barClose}:${spec.colour}:${spec.length}:${spec.harmonics}`;
    let t = this.memo.get(key);
    if (!t) {
      t = signalTail(c.bars, spec, 8);
      this.memo.set(key, t);
      if (this.memo.size > 5000) this.memo.clear();
    }
    return t.slice(-n);
  }

  /** Direction for an account on `symbol`, or undefined while candles are missing. */
  direction(symbol: string, spec: FsvoSpec, curDir: number): number | undefined {
    const entry = this.tail(symbol, spec.tf, spec, Math.max(1, spec.confirm));
    if (!entry) return undefined;
    const trend = spec.htf ? this.tail(symbol, spec.htf, spec, 1)?.[0] : undefined;
    if (spec.htf && trend === undefined) return undefined;
    return specDirection(entry, trend, spec, curDir);
  }
}
