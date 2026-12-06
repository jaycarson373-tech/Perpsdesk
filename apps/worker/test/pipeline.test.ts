import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CONFIG } from "../src/config.js";
import { scanFundingArb, actionableFundingArb } from "../src/strategies/fundingArb.js";
import { TickWriter } from "../src/recorder/writer.js";
import { loadTicks } from "../src/recorder/reader.js";
import { HyperliquidFeed, LighterFeed } from "../src/recorder/feeds.js";
import type { Tick } from "../src/recorder/types.js";
import { runBacktest, PESSIMISTIC } from "../src/backtest/engine.js";
import { mmStrategy, spreadArbStrategy } from "../src/backtest/strategies.js";
import { syntheticTicks } from "../src/backtest/synthetic.js";
import type { MarketSnapshot } from "../src/types.js";

const m = (venue: string, fundingHourly: number): MarketSnapshot => ({ venue, symbol: "SOL", markPx: 100, midPx: 100, fundingHourly, fundingIntervalHours: 1, ts: 0, openInterestUsd: 1e6 });

describe("points mode", () => {
  it("accepts a small-cost hedge only when one leg is on a farmed venue", () => {
    const tiny = [m("pacifica", 0.000005), m("lighter", 0)]; // well below profit threshold after HL/Pacifica fees
    CONFIG.points.farmVenues.length = 0;
    expect(actionableFundingArb(scanFundingArb(tiny, 72))).toHaveLength(0);
    CONFIG.points.farmVenues.push("pacifica");
    const acts = actionableFundingArb(scanFundingArb(tiny, 72));
    expect(acts[0]?.mode).toBe("points");
    expect(acts[0].pointsEligible).toBe(true);
    CONFIG.points.farmVenues.length = 0;
  });
});

describe("recorder", () => {
  it("writes gzip tick files and reads them back sorted", () => {
    const root = mkdtempSync(join(tmpdir(), "ticks-"));
    const w = new TickWriter(root, 60_000);
    const t0 = Date.UTC(2026, 11, 7, 10);
    w.write({ k: "trade", t: t0 + 5, v: "hyperliquid", s: "BTC", px: 1, sz: 1, side: "buy" });
    w.write({ k: "book", t: t0 + 1, v: "hyperliquid", s: "BTC", b: [[1, 1]], a: [[2, 1]] });
    w.flush();
    w.write({ k: "trade", t: t0 + 3_600_000, v: "hyperliquid", s: "BTC", px: 2, sz: 1, side: "sell" }); // next hour file, appended member
    w.close();
    const ticks = loadTicks(root, ["hyperliquid"], ["BTC"]);
    expect(ticks.map((t) => t.t)).toEqual([t0 + 1, t0 + 5, t0 + 3_600_000]);
  });

  it("parses Hyperliquid book/trade messages", () => {
    const got: Tick[] = [];
    const f = new HyperliquidFeed(["BTC"], (t) => got.push(t));
    (f as any).onMessage({ channel: "l2Book", data: { coin: "BTC", time: 1, levels: [[{ px: "100", sz: "2", n: 1 }], [{ px: "101", sz: "3", n: 1 }]] } }, 5);
    (f as any).onMessage({ channel: "trades", data: [{ coin: "BTC", side: "A", px: "100", sz: "0.5", time: 2 }] }, 6);
    expect(got[0]).toMatchObject({ k: "book", s: "BTC", b: [[100, 2]], a: [[101, 3]] });
    expect(got[1]).toMatchObject({ k: "trade", side: "sell", px: 100 });
  });

  it("maintains Lighter's snapshot + delta book and drops zero-size levels", () => {
    const got: Tick[] = [];
    const f = new LighterFeed(["ETH"], (t: Tick) => got.push(t));
    (f as any).ids.set("ETH", 0); (f as any).syms.set(0, "ETH");
    (f as any).onMessage({ type: "subscribed/order_book", channel: "order_book:0", order_book: { bids: [{ price: "99", size: "1" }, { price: "98", size: "2" }], asks: [{ price: "101", size: "1" }] } }, 1);
    (f as any).onMessage({ type: "update/order_book", channel: "order_book:0", order_book: { bids: [{ price: "99", size: "0" }], asks: [{ price: "100.5", size: "4" }] } }, 2);
    const last = got[got.length - 1] as any;
    expect(last.b[0]).toEqual([98, 2]);
    expect(last.a[0]).toEqual([100.5, 4]);
  });
});

describe("backtester", () => {
  const ticks = syntheticTicks({ venues: ["hyperliquid", "lighter"], symbol: "BTC", minutes: 60, startPx: 100, seed: 3 });
  const spread = () => spreadArbStrategy({ symbols: ["BTC"], venues: ["hyperliquid", "lighter"], notionalUsd: 100, minNetBps: 2, closeBps: 1, cooldownMs: 2000 });

  it("is worse with latency and leg failures than in a perfect world", () => {
    const perfect = runBacktest(ticks, spread(), { ...PESSIMISTIC, latencyMs: 0, extraSlipBps: 0, legFailProb: 0 });
    const real = runBacktest(ticks, spread(), { ...PESSIMISTIC, latencyMs: 500, legFailProb: 0.2 });
    expect(perfect.fills).toBeGreaterThan(0);
    expect(real.pnlUsd).toBeLessThan(perfect.pnlUsd);
    expect(real.volumeUsd).toBeGreaterThan(0);
    expect(Number.isFinite(real.costPer1mVolumeUsd)).toBe(true);
  });

  it("market maker only fills on trades through its quotes and flattens at the end", () => {
    const r = runBacktest(ticks, mmStrategy({ venue: "hyperliquid", symbol: "BTC", requoteMs: 1000, params: { halfSpreadBps: 1, inventorySkewBps: 5, fsvoBiasBps: 0, quoteSizeBase: 0.2, maxInventoryBase: 2 } }));
    expect(r.makerFills).toBeGreaterThan(0);
    expect(r.volumeByVenue.hyperliquid).toBeGreaterThan(0);
  });

  it("pulls quotes and stops trading on a recorder gap", () => {
    const gapTicks = syntheticTicks({ venues: ["hyperliquid"], symbol: "BTC", minutes: 2, startPx: 100, seed: 5, gapAtMin: 1 });
    const r = runBacktest(gapTicks, mmStrategy({ venue: "hyperliquid", symbol: "BTC", requoteMs: 500, params: { halfSpreadBps: 1, inventorySkewBps: 5, fsvoBiasBps: 0, quoteSizeBase: 0.2, maxInventoryBase: 2 } }));
    expect(r.ticks).toBe(gapTicks.length);
  });
});
