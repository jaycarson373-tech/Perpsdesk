import { describe, expect, it } from "vitest";
import { generateGrid100, GRID100_VENUES, variantLabel } from "../src/accounts/accounts.js";
import { FSVO_PICKS } from "../src/accounts/fsvoPicks.js";
import { aggregateBars, specDirection } from "../src/fsvo/specSignals.js";
import { fsvoSpecOf } from "../src/engine.js";

describe("grid100", () => {
  const g = generateGrid100();

  it("is 10 wallets x 10 venues, $200 each, one account per wallet per venue", () => {
    expect(g).toHaveLength(100);
    expect(new Set(g.map((a) => a.id)).size).toBe(100);
    expect(new Set(g.map((a) => a.venue))).toEqual(new Set(GRID100_VENUES));
    for (const w of new Set(g.map((a) => a.wallet))) {
      const mine = g.filter((a) => a.wallet === w);
      expect(mine).toHaveLength(10);
      expect(new Set(mine.map((a) => a.venue)).size).toBe(10);
      expect(mine.reduce((s, a) => s + a.capitalUsd, 0)).toBe(2000);
    }
  });

  it("runs 100 different setups: 50 FSVO, 21 funding arb, 11 spread arb, 18 MM", () => {
    const count = (s: string) => g.filter((a) => a.strategy === s).length;
    expect([count("fsvo"), count("funding_arb"), count("spread_arb"), count("market_making")]).toEqual([50, 21, 11, 18]);
    const keys = g.map((a) => `${a.strategy}|${JSON.stringify({ ...a.variant, note: undefined })}`);
    expect(new Set(keys).size).toBe(100);
    expect(new Set(g.map((a) => variantLabel(a))).size).toBe(100);
  });

  it("never market-makes on Imperial (no maker side)", () => {
    expect(g.filter((a) => a.venue === "imperial" && a.strategy === "market_making")).toHaveLength(0);
  });

  it("every FSVO account carries its own spec, and every timeframe 1m..4h is forward-tested", () => {
    const f = g.filter((a) => a.strategy === "fsvo");
    expect(f.every((a) => fsvoSpecOf(a))).toBe(true);
    expect(new Set(f.map((a) => a.variant.timeframe))).toEqual(new Set(["1m", "3m", "5m", "15m", "30m", "1h", "2h", "3h", "4h"]));
    expect(FSVO_PICKS.some((p) => p.tf === "5m" && p.htf === "15m")).toBe(true); // "trade 5m while 15m is green"
  });
});

describe("per-account FSVO rules (match the backtest)", () => {
  it("trend gate: flat unless the trend timeframe agrees", () => {
    expect(specDirection([1], 1, { confirm: 1, longOnly: false, htf: "15m" }, 0)).toBe(1);
    expect(specDirection([1], -1, { confirm: 1, longOnly: false, htf: "15m" }, 0)).toBe(0);
    expect(specDirection([1], 0, { confirm: 1, longOnly: false, htf: "15m" }, 0)).toBe(0);
  });
  it("confirm: a new direction needs N matching closed bars, otherwise keep what we hold", () => {
    expect(specDirection([-1, 1], undefined, { confirm: 2, longOnly: false }, -1)).toBe(-1);
    expect(specDirection([1, 1], undefined, { confirm: 2, longOnly: false }, -1)).toBe(1);
  });
  it("long-only turns shorts flat", () => {
    expect(specDirection([-1], undefined, { confirm: 1, longOnly: true }, 0)).toBe(0);
  });
  it("3h candles are built from complete 1h buckets aligned to UTC", () => {
    const H = 3600e3, t0 = Date.UTC(2026, 11, 11, 1);
    const bars = [0, 1, 2, 3, 4, 5, 6].map((i) => ({ t: t0 + i * H, closeTs: t0 + (i + 1) * H - 1, open: i, high: i + 1, low: i - 1, close: i + 0.5, volume: 1 }));
    const out = aggregateBars(bars, 3 * H);
    // 01:00 and 02:00 are a partial 00-03 bucket (dropped); 03-06 is complete; 06-09 has one bar (dropped).
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ t: Date.UTC(2026, 11, 11, 3), open: 2, high: 5, low: 1, close: 4.5, volume: 3 });
  });
});
