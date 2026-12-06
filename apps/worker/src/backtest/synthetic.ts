import type { Tick } from "../recorder/types.js";

/**
 * Synthetic recorded data for tests and demos: two or more venues tracking one fair price,
 * with per-venue noise, occasional dislocations, trades, and an optional recorder gap.
 */
export function syntheticTicks(o: { venues: string[]; symbol: string; minutes: number; startPx: number; seed?: number; gapAtMin?: number }): Tick[] {
  let s = (o.seed ?? 1) >>> 0;
  const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const out: Tick[] = [];
  const t0 = Date.UTC(2026, 11, 7);
  let fair = o.startPx;
  const off = new Map(o.venues.map((v) => [v, 0]));
  for (let ms = 0; ms < o.minutes * 60_000; ms += 250) {
    const t = t0 + ms;
    fair *= 1 + (r() - 0.5) * 0.0004;
    for (const v of o.venues) {
      // mean-reverting venue offset with rare jumps
      let x = off.get(v)! * 0.97 + (r() - 0.5) * 0.00008;
      if (r() < 0.002) x += (r() - 0.5) * 0.004;
      off.set(v, x);
      if (o.gapAtMin !== undefined && v === o.venues[0] && ms === o.gapAtMin * 60_000) {
        out.push({ k: "gap", t, v, s: o.symbol, from: t - 30_000, to: t, reason: "synthetic" });
      }
      const mid = fair * (1 + x), half = mid * 0.00006;
      const b: [number, number][] = Array.from({ length: 10 }, (_, i) => [mid - half - i * mid * 0.00004, 1 + r() * 3]);
      const a: [number, number][] = Array.from({ length: 10 }, (_, i) => [mid + half + i * mid * 0.00004, 1 + r() * 3]);
      out.push({ k: "book", t, v, s: o.symbol, b, a });
      if (r() < 0.3) {
        const buy = r() < 0.5;
        out.push({ k: "trade", t: t + 1, v, s: o.symbol, px: buy ? a[0][0] * (1 + r() * 0.0002) : b[0][0] * (1 - r() * 0.0002), sz: 0.1 + r() * 2, side: buy ? "buy" : "sell" });
      }
    }
  }
  return out.sort((x, y) => x.t - y.t);
}
