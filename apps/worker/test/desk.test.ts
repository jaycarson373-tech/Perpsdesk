import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "desk-"));

let mod: typeof import("../src/points/points.js");
let acc: typeof import("../src/accounts/accounts.js");
let sig: typeof import("../src/fsvo/signals.js");
let led: typeof import("../src/exec/ledger.js");
let ks: typeof import("../src/accounts/keystore.js");

beforeAll(async () => {
  mod = await import("../src/points/points.js");
  acc = await import("../src/accounts/accounts.js");
  sig = await import("../src/fsvo/signals.js");
  led = await import("../src/exec/ledger.js");
  ks = await import("../src/accounts/keystore.js");
});

describe("accounts", () => {
  it("generates 100 accounts with ~40% FSVO", () => {
    const g = acc.generateGrid(10, ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"]);
    expect(g).toHaveLength(100);
    expect(g.filter((a) => a.strategy === "fsvo")).toHaveLength(40);
    expect(new Set(g.map((a) => a.id)).size).toBe(100);
  });
  it("caps active accounts per venue (default 10, per BUILD_PLAN) and skips venues without adapters", () => {
    const g = acc.generateGrid(12, ["hyperliquid", "variational"]);
    const r = acc.resolveActive(g);
    expect(r.filter((a) => a.venue === "hyperliquid" && a.active)).toHaveLength(10);
    expect(r.find((a) => a.venue === "hyperliquid" && !a.active)?.blockedReason).toMatch(/venue cap \(10\)/);
    expect(r.filter((a) => a.venue === "variational")).toHaveLength(12);
    expect(r.every((a) => a.venue !== "variational" || !a.active)).toBe(true);
  });
});

describe("FSVO", () => {
  it("normalizes TradingView tickers", () => {
    expect(sig.normalizeSymbol("BINANCE:BTCUSDT.P")).toBe("BTC");
    expect(sig.normalizeSymbol("SOL-PERP")).toBe("SOL");
    expect(sig.normalizeSymbol("HYPEUSDC")).toBe("HYPE");
  });
  it("computes weighted confluence and drops stale signals", () => {
    const b = new sig.SignalBook();
    const now = 1_000_000_000;
    b.ingest({ secret: "", symbol: "BTCUSDT", timeframe: "4h", signal: "long", indicator: "FSVO" }, now);
    b.ingest({ secret: "", symbol: "BTCUSDT", timeframe: "1m", signal: "short", indicator: "FSVO" }, now);
    const c = b.confluence("BTC", sig.DEFAULT_WEIGHTS, now);
    expect(c.score).toBeGreaterThan(0.8); // 4h outweighs 1m
    expect(b.get("BTC", "1m", now + 10 * 60_000)).toBeUndefined(); // 1m stale after 3 bars
  });
});

describe("ledger", () => {
  it("tracks realized pnl, fees and funding", () => {
    const l = new led.Ledger();
    l.applyFill({ idempotencyKey: "1", accountId: "a", venue: "v", symbol: "ETH", side: "buy", sizeBase: 1, px: 100, feeUsd: 0.1, maker: false, ts: 0 });
    l.applyFill({ idempotencyKey: "2", accountId: "a", venue: "v", symbol: "ETH", side: "sell", sizeBase: 1, px: 110, feeUsd: 0.1, maker: false, ts: 0 });
    expect(l.book("a").realizedPnlUsd).toBeCloseTo(10);
    expect(l.book("a").feesUsd).toBeCloseTo(0.2);
    l.applyFill({ idempotencyKey: "3", accountId: "a", venue: "v", symbol: "ETH", side: "sell", sizeBase: 2, px: 100, feeUsd: 0, maker: false, ts: 0 });
    expect(l.accrueFunding("a", "ETH", 100, 0.0001, 1)).toBeCloseTo(0.02); // short receives positive funding
  });
});

describe("points model", () => {
  it("recovers a venue's points-per-volume formula", () => {
    const rows = Array.from({ length: 12 }, (_, i) => {
      const volumeUsd = 10_000 * (i + 1), makerVolumeUsd = 3_000 * ((i * 7) % 5);
      return { week: "2026-12-07", accountId: `a${i}`, wallet: "w", venue: "pacifica", strategy: "fsvo", volumeUsd, makerVolumeUsd, avgOpenInterestUsd: 500 * (i % 3), feesUsd: volumeUsd * 0.0004, pnlUsd: 0, tradeCount: 10 + i, activeDays: 7, points: volumeUsd / 1000 + makerVolumeUsd / 500 };
    });
    const model = mod.fitPointsModel(rows, "pacifica")!;
    expect(model.r2).toBeGreaterThan(0.99);
    expect(model.topDriver).toBe("volumeUsd");
    expect(mod.toCsv(rows).split("\n")).toHaveLength(13);
  });
});

describe("keystore", () => {
  it("round-trips an encrypted key", () => {
    ks.putKey("w01", "secret-key-material", "pass");
    expect(ks.getKey("w01", "pass")).toBe("secret-key-material");
    expect(() => ks.getKey("w01", "wrong")).toThrow();
  });
});
