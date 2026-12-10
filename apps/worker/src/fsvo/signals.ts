import { z } from "zod";
import { CONFIG, type Timeframe } from "../config.js";

/**
 * FSVO lives in TradingView (Insilico suite) and can't be recomputed here.
 * Set one TradingView alert per symbol x timeframe with this webhook JSON:
 *   {"secret":"<TV_WEBHOOK_SECRET>","symbol":"{{ticker}}","timeframe":"5m","signal":"long","price":{{close}}}
 * signal: "long" | "short" | "flat"
 */
export const TvAlert = z.object({
  secret: z.string(),
  symbol: z.string().min(1),
  timeframe: z.enum(CONFIG.fsvo.timeframes),
  signal: z.enum(["long", "short", "flat"]),
  price: z.coerce.number().optional(),
  indicator: z.string().default("FSVO"),
});
export type TvAlert = z.infer<typeof TvAlert>;

export interface SignalState { signal: "long" | "short" | "flat"; price?: number; ts: number; source?: string; value?: number; state?: string }

const TF_MINUTES: Record<Timeframe, number> = { "1m": 1, "3m": 3, "5m": 5, "15m": 15, "30m": 30, "45m": 45, "1h": 60, "2h": 120, "3h": 180, "4h": 240 };

/** Longer timeframes get more weight in the confluence score (sqrt of minutes). Tunable after testing. */
export const DEFAULT_WEIGHTS: Record<Timeframe, number> = Object.fromEntries(
  CONFIG.fsvo.timeframes.map((tf) => [tf, Math.sqrt(TF_MINUTES[tf])]),
) as Record<Timeframe, number>;

/** Normalize "BINANCE:BTCUSDT.P" / "BTCUSDT" / "BTC-PERP" -> "BTC". */
export function normalizeSymbol(raw: string): string {
  const s = raw.toUpperCase().split(":").pop()!.replace(/\.P$/, "");
  return s.replace(/(-PERP|PERP|USDT|USDC|USD)$/, "").replace(/[-_/]$/, "");
}

export class SignalBook {
  private state = new Map<string, Map<Timeframe, SignalState>>();

  ingest(a: TvAlert, now = Date.now(), extra: { value?: number; state?: string } = {}) {
    const sym = normalizeSymbol(a.symbol);
    const m = this.state.get(sym) ?? this.state.set(sym, new Map()).get(sym)!;
    m.set(a.timeframe, { signal: a.signal, price: a.price, ts: now, source: a.indicator, ...extra });
    return sym;
  }

  get(symbol: string, tf: Timeframe, now = Date.now()): SignalState | undefined {
    const s = this.state.get(symbol)?.get(tf);
    if (!s) return undefined;
    const staleMs = TF_MINUTES[tf] * 60_000 * CONFIG.fsvo.staleBars;
    return now - s.ts > staleMs ? undefined : s;
  }

  /** Weighted vote across timeframes: -1 (all short) .. +1 (all long). Stale/missing timeframes are ignored. */
  confluence(symbol: string, weights = DEFAULT_WEIGHTS, now = Date.now()): { score: number; coverage: number } {
    let num = 0, den = 0, total = 0;
    for (const tf of CONFIG.fsvo.timeframes) {
      total += weights[tf];
      const s = this.get(symbol, tf, now);
      if (!s) continue;
      const v = s.signal === "long" ? 1 : s.signal === "short" ? -1 : 0;
      num += v * weights[tf];
      den += weights[tf];
    }
    return { score: den ? num / den : 0, coverage: total ? den / total : 0 };
  }

  matrix(now = Date.now()) {
    return [...this.state.keys()].map((symbol) => ({
      symbol,
      ...Object.fromEntries(CONFIG.fsvo.timeframes.map((tf) => [tf, this.get(symbol, tf, now)?.signal ?? null])),
      ...this.confluence(symbol, DEFAULT_WEIGHTS, now),
    }));
  }
}
