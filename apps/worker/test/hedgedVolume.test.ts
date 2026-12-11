import { minHoldMs } from "../src/config.js";
import { describe, expect, it } from "vitest";
import { generateGrid100, generateImperialSuite, generateRealMain, generateRwaSuite, resolveActive, suiteOf, variantLabel } from "../src/accounts/accounts.js";
import { hvCostAt } from "../src/engine.js";
import type { ExecCost } from "../src/strategies/execCost.js";
import { bestPerPair, scanHedgedVolume } from "../src/strategies/hedgedVolume.js";
import type { MarketSnapshot } from "../src/types.js";

const mk = (venue: string, symbol: string, fundingHourly: number, markPx = 100): MarketSnapshot =>
  ({ venue, symbol, markPx, midPx: markPx, fundingHourly, fundingIntervalHours: 1, volume24hUsd: 5e6, openInterestUsd: 5e6, ts: 0 });
const cost = (halfSpreadBps: number): ExecCost => ({ halfSpreadFrac: halfSpreadBps / 1e4, buySlipFrac: 0, sellSlipFrac: 0, depthUsd: 1e5, fillable: true });

describe("hedged volume scan", () => {
  // lighter 0/0 fees, qfex 0 maker / 1.5bp taker (config.ts)
  const markets = [mk("lighter", "NVDA", 0.00002), mk("qfex", "NVDA", 0.00001)];
  const costs = new Map([["lighter:NVDA", cost(0.5)], ["qfex:NVDA", cost(1)]]);
  const opps = scanHedgedVolume(markets, { costs, holdHours: 1, legUsd: 150, now: Date.UTC(2026, 11, 9, 16) });

  it("longs the lower-funding venue and prices every style", () => {
    expect(opps.every((o) => o.longVenue === "qfex" && o.shortVenue === "lighter")).toBe(true);
    expect(new Set(opps.map((o) => `${o.style}:${o.makerLeg ?? ""}`))).toEqual(new Set(["taker:", "maker-taker:long", "maker-taker:short"]));
  });

  it("cost per $1M = (fees + spread - funding) / 4 x 1e6", () => {
    const mt = opps.find((o) => o.style === "maker-taker" && o.makerLeg === "long")!; // maker on qfex (0), taker on lighter (0)
    expect(mt.feeBps).toBeCloseTo(0, 9);
    expect(mt.spreadBps).toBeCloseTo(1, 9); // lighter half spread crossed twice
    expect(mt.fundingBps).toBeCloseTo(0.1, 9); // (2 - 1) bp/h x 1h
    expect(mt.costPer1m).toBeCloseTo(((1 - 0.1) / 4) * 100, 6);
    expect(hvCostAt(mt, 60)).toBeCloseTo(mt.costPer1m, 6);
    expect(hvCostAt(mt, 240)).toBeLessThan(mt.costPer1m); // longer hold collects more funding
    const t = opps.find((o) => o.style === "taker")!;
    expect(t.feeBps).toBeCloseTo(2 * 1.5, 9); // qfex taker both ways
    expect(t.costPer1m).toBeGreaterThan(mt.costPer1m);
    expect(bestPerPair(opps)).toHaveLength(1);
  });

  it("flags different contracts and closed stock sessions", () => {
    const gap = scanHedgedVolume([mk("lighter", "X", 0, 100), mk("qfex", "X", 0, 110)], { costs: new Map([["lighter:X", cost(1)], ["qfex:X", cost(1)]]) });
    expect(gap.every((o) => !o.ok && o.flags.some((f) => f.startsWith("price gap")))).toBe(true);
    const sat = Date.UTC(2026, 11, 12, 16); // Saturday
    const closed = scanHedgedVolume([mk("tradexyz", "NVDA", 0), mk("qfex", "NVDA", 0)], { costs: new Map([["tradexyz:NVDA", cost(1)], ["qfex:NVDA", cost(1)]]), now: sat });
    expect(closed.every((o) => o.rwa && o.flags.includes("underlying closed"))).toBe(true);
  });
});

describe("RWA / Robinhood suite", () => {
  const suite = generateRwaSuite(200);
  it("50 hedged-volume accounts, 4 RWA venues + a Lighter hedge sub-account per wallet, one setup per wallet", () => {
    expect(suite).toHaveLength(50);
    expect(new Set(suite.map((a) => a.venue))).toEqual(new Set(["lighterrh", "qfex", "entropy", "tradexyz", "lighter"]));
    expect(suite.filter((a) => a.venue === "lighter").every((a) => a.id.endsWith("-lighter-hv"))).toBe(true);
    for (const w of new Set(suite.map((a) => a.wallet))) expect(new Set(suite.filter((a) => a.wallet === w).map((a) => variantLabel(a))).size).toBe(1);
    expect(new Set(suite.map((a) => variantLabel(a))).size).toBe(10);
    expect(suite.filter((a) => a.variant.hvEntry === "basis").length).toBe(20); // 4 wallets x 5 accounts
  });
  it("ids don't collide with grid100 and suites label every account", () => {
    const all = [...generateGrid100(200), ...suite];
    expect(new Set(all.map((a) => a.id)).size).toBe(150);
    // The Lighter hedge sub-account shares its wallet's venue slot: all 150 stay under the 10-wallet cap.
    expect(resolveActive(all).every((a) => a.active)).toBe(true);
    expect(suiteOf(suite[0])).toContain("RWA");
    expect(new Set(all.map(suiteOf)).size).toBe(5);
  });
  it("REAL main: one REAL account + its Lighter hedge, same wallet and group, all active alongside grid100 + suite", () => {
    const rm = generateRealMain(200);
    expect(rm.map((a) => a.venue)).toEqual(["real", "lighter"]);
    expect(new Set(rm.map((a) => a.wallet)).size).toBe(1);
    expect(rm.every((a) => a.variant.hvGroup === "real-main" && suiteOf(a) === "REAL main (hedged volume)")).toBe(true);
    const all = [...generateGrid100(200), ...suite, ...rm];
    expect(new Set(all.map((a) => a.id)).size).toBe(152);
    expect(resolveActive(all).every((a) => a.active)).toBe(true);
  });
  it("Imperial held-OI suite replaces grid100's Imperial account on w01-w05, holds >= the 10-min rule", () => {
    const imp = generateImperialSuite(200);
    expect(imp).toHaveLength(10);
    expect(imp.filter((a) => a.venue === "imperial").map((a) => a.id)).toEqual(["w01-imperial", "w02-imperial", "w03-imperial", "w04-imperial", "w05-imperial"]);
    expect(imp.every((a) => (a.variant.holdMin ?? 0) >= 10 && a.variant.hvStyle === "taker" && suiteOf(a) === "Imperial held-OI suite")).toBe(true);
    const ids = new Set(imp.map((a) => a.id));
    const all = [...generateGrid100(200).filter((a) => !ids.has(a.id)), ...suite, ...generateRealMain(200), ...imp];
    expect(new Set(all.map((a) => a.id)).size).toBe(all.length);
    expect(all.filter((a) => a.venue === "imperial")).toHaveLength(10);
    expect(resolveActive(all).every((a) => a.active)).toBe(true);
    expect(minHoldMs("imperial", "lighter")).toBe(600_000);
    expect(minHoldMs("lighter", "real")).toBe(0);
  });
});
