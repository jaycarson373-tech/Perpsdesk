import { CONFIG, type FsvoColour, type Timeframe } from "../config.js";
import { postJson } from "../venues/http.js";
import { DOT, fsvzo, type Candle, type FsvzoRow } from "./fsvzo.js";
import type { SignalBook } from "./signals.js";

/**
 * Built-in FSVZO signals: pulls Hyperliquid candles (public, no key), runs the exact FSVZO port on CLOSED candles only,
 * and writes long / short / flat into the same SignalBook the TradingView webhook feeds. Each symbol x timeframe is
 * recomputed once per new closed candle. Hyperliquid has no 45m or 3h candles, so those timeframes stay webhook-only.
 */
const HL_INTERVALS = new Set(["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h"]);
const TF_MS: Record<string, number> = { "1m": 60e3, "3m": 180e3, "5m": 300e3, "15m": 900e3, "30m": 1800e3, "1h": 3600e3, "2h": 7200e3, "4h": 14400e3 };
const BARS = 200; // FSVZO needs ~32 (Fourier) + ~45 (EMA warm-up); 200 keeps the EMA converged.

interface HlCandle { t: number; T: number; o: string; h: string; l: string; c: string; v: string }

export type CandleFetcher = (symbol: string, tf: Timeframe, bars: number) => Promise<(Candle & { t: number; closeTs: number })[]>;

export const hyperliquidCandles: CandleFetcher = async (symbol, tf, bars) => {
  const end = Date.now();
  const rows = await postJson<HlCandle[]>("https://api.hyperliquid.xyz/info", {
    type: "candleSnapshot", req: { coin: symbol, interval: tf, startTime: end - bars * TF_MS[tf], endTime: end },
  });
  return rows.map((r) => ({ t: r.t, closeTs: r.T, open: +r.o, high: +r.h, low: +r.l, close: +r.c, volume: +r.v }));
};

/** One FSVZO row -> desk signal. */
export function toSignal(row: FsvzoRow | undefined, colour: FsvoColour): "long" | "short" | "flat" {
  if (!row || Number.isNaN(row.fsvzo)) return "flat";
  if (colour === "line") return row.rising ? "long" : "short";
  const d = DOT[row.state];
  return d === "green" ? "long" : d === "red" ? "short" : "flat";
}

export class FsvzoFeed {
  private lastBar = new Map<string, number>();
  constructor(private book: SignalBook, private fetchCandles: CandleFetcher = hyperliquidCandles, private log: (m: string) => void = () => {}) {}

  /** Timeframes the feed can compute. */
  static timeframes(): Timeframe[] { return CONFIG.fsvo.timeframes.filter((tf) => HL_INTERVALS.has(tf)) as Timeframe[]; }

  /** Recompute every symbol x timeframe whose candle closed since its last run. Returns how many were updated. */
  async refresh(now = Date.now()): Promise<number> {
    if (CONFIG.fsvo.source === "webhook") return 0;
    let updated = 0;
    const jobs: Promise<void>[] = [];
    for (const symbol of CONFIG.fsvo.symbols) {
      for (const tf of FsvzoFeed.timeframes()) {
        const key = `${symbol}:${tf}`;
        const barClose = Math.floor(now / TF_MS[tf]) * TF_MS[tf];
        if ((this.lastBar.get(key) ?? 0) >= barClose) continue;
        jobs.push((async () => {
          try {
            const all = await this.fetchCandles(symbol, tf, BARS);
            const closed = all.filter((c) => c.closeTs < now);
            if (closed.length < 40) return;
            const rows = fsvzo(closed);
            const last = rows[rows.length - 1];
            const signal = toSignal(last, CONFIG.fsvo.colour);
            this.book.ingest({ secret: "", symbol, timeframe: tf, signal, price: closed[closed.length - 1].close, indicator: "FSVZO-code" }, now,
              { value: last.fsvzo, state: last.state });
            this.lastBar.set(key, barClose);
            updated++;
          } catch (e) {
            this.log(`FSVZO ${key} candles failed: ${String(e).slice(0, 120)}`);
          }
        })());
      }
    }
    await Promise.all(jobs);
    return updated;
  }
}

/** Runs the feed every 20 s (cheap: only timeframes with a newly closed candle are fetched). */
export function startFsvzoFeed(book: SignalBook, log: (m: string) => void, everyMs = 20_000) {
  const feed = new FsvzoFeed(book, hyperliquidCandles, log);
  let busy = false;
  const run = async () => { if (busy) return; busy = true; try { await feed.refresh(); } finally { busy = false; } };
  void run();
  return setInterval(run, everyMs);
}
