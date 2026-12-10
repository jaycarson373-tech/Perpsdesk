import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { classify, ema, fsvzo } from "../src/fsvo/fsvzo.js";

/**
 * Fixtures: real Hyperliquid candles (BTC 1h, ETH 3m, captured 2026-12-10) run through perpbot/perpbot/fsvzo.py.
 * Regenerate with the snippet in docs/VENUES.md if the Python ever changes; this test must keep passing.
 */
const FIX = JSON.parse(readFileSync(new URL("./fixtures/fsvzo_parity.json", import.meta.url), "utf8")) as Record<string, {
  candles: { open: number; high: number; low: number; close: number; volume: number }[];
  fsvzo: (number | null)[]; noise: (number | null)[]; rising: boolean[]; state: string[];
}>;

describe("FSVZO parity with perpbot/fsvzo.py", () => {
  for (const [name, f] of Object.entries(FIX)) {
    it(`${name}: every bar's value, slope, noise ratio and state match the Python`, () => {
      const rows = fsvzo(f.candles);
      expect(rows).toHaveLength(f.fsvzo.length);
      rows.forEach((r, i) => {
        const py = f.fsvzo[i];
        if (py === null) expect(Number.isNaN(r.fsvzo)).toBe(true);
        else expect(r.fsvzo).toBeCloseTo(py, 8);
        const pn = f.noise[i];
        if (pn === null) expect(Number.isNaN(r.noiseRatio)).toBe(true);
        else expect(r.noiseRatio).toBeCloseTo(pn, 8);
        expect(r.rising).toBe(f.rising[i]);
        expect(r.state).toBe(f.state[i]);
      });
    });
  }
});

describe("FSVZO pieces", () => {
  it("ema matches pandas ewm(adjust=False) incl. leading NaN", () => {
    expect(ema([NaN, 1, 2], 3)).toEqual([NaN, 1, 1.5]);
  });
  it("classifies zones, trend and noise gate in perpbot's order", () => {
    expect(classify(50, true, false)).toBe("overbought");
    expect(classify(-45, true, false)).toBe("oversold");
    expect(classify(20, true, false)).toBe("strong_bull");
    expect(classify(5, true, false)).toBe("bull");
    expect(classify(-20, false, false)).toBe("strong_bear");
    expect(classify(-5, false, false)).toBe("bear");
    expect(classify(50, true, true)).toBe("neutral");
  });
});
