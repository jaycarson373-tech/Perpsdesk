import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AccountStatus } from "../src/accounts/accounts.js";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "desk-settings-"));

let cfg: typeof import("../src/config.js");
let st: typeof import("../src/settings/store.js");
let ap: typeof import("../src/settings/apply.js");
let acc: typeof import("../src/accounts/accounts.js");
let fa: typeof import("../src/strategies/fundingArb.js");
let eng: typeof import("../src/engine.js");

beforeAll(async () => {
  cfg = await import("../src/config.js");
  st = await import("../src/settings/store.js");
  ap = await import("../src/settings/apply.js");
  acc = await import("../src/accounts/accounts.js");
  fa = await import("../src/strategies/fundingArb.js");
  eng = await import("../src/engine.js");
});

let store: import("../src/settings/store.js").SettingsStore;
beforeEach(async () => {
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "desk-settings-"));
  cfg.CONFIG.dataDir = process.env.DATA_DIR;
  store = new st.SettingsStore();
  ap.applySettings(ap.DEFAULT_SETTINGS);
});

describe("settings store", () => {
  it("starts from env defaults that validate, with every venue capped at 10", () => {
    const s = store.get();
    expect(s.risk.maxNotionalPerAccountUsd).toBe(500);
    expect(Object.values(s.venues).every((v) => v.maxAccounts === 10 && !v.liveEnabled)).toBe(true);
  });

  it("applies a patch to the running CONFIG and logs the diff", () => {
    const e = store.update({ risk: { maxNotionalPerAccountUsd: 300 }, venues: { lighter: { maxAccounts: 4 } } }, { note: "tighten" })!;
    expect(cfg.CONFIG.risk.maxNotionalPerAccountUsd).toBe(300);
    expect(cfg.VENUES.lighter.maxAccountsConfirmed).toBe(4);
    expect(e.changes.map((c) => c.path).sort()).toEqual(["risk.maxNotionalPerAccountUsd", "venues.lighter.maxAccounts"]);
    expect(store.log()[0].note).toBe("tighten");
    expect(new st.SettingsStore().get().risk.maxNotionalPerAccountUsd).toBe(300); // persisted
  });

  it("rejects invalid values and leaves settings untouched", () => {
    expect(() => store.update({ risk: { maxLeverage: 500 } })).toThrow(/Invalid settings/);
    expect(() => store.update({ venues: { lighter: { maxAccounts: 11 } } })).toThrow();
    expect(() => store.update({ nope: 1 })).toThrow();
    expect(store.get().risk.maxLeverage).toBe(5);
  });

  it("needs the typed confirmation to open a live gate", () => {
    expect(() => store.update({ venues: { hyperliquid: { liveEnabled: true } } })).toThrow(/GO LIVE/);
    expect(() => store.update({ accounts: { "w01-hyperliquid": { mode: "live" } } }, { confirm: "go live" })).toThrow(/GO LIVE/);
    store.update({ accounts: { "w01-hyperliquid": { mode: "live" } } }, { confirm: "GO LIVE" });
    expect(store.get().accounts["w01-hyperliquid"].mode).toBe("live");
    // Turning it back down needs no confirmation.
    store.update({ accounts: { "w01-hyperliquid": { mode: "paper" } } });
  });

  it("reverts a change, and null removes an override", () => {
    store.update({ accounts: { "w02-lighter": { sizeUsd: 80 } } });
    const e = store.update({ fundingArb: { minNetApr: 0.4 } })!;
    store.revert(e.id);
    expect(store.get().fundingArb.minNetApr).toBe(0.1); // the default
    expect(store.get().accounts["w02-lighter"].sizeUsd).toBe(80);
    store.update({ accounts: { "w02-lighter": null } });
    expect(store.get().accounts["w02-lighter"]).toBeUndefined();
    expect(store.log()[0].kind).toBe("update");
    expect(store.log()[1].kind).toBe("revert");
  });

  it("presets save, clone, load and delete, and never touch accounts or live switches", () => {
    store.update({ accounts: { "w01-pacifica": { mode: "off" } }, venues: { pacifica: { liveEnabled: true } } }, { confirm: "GO LIVE" });
    store.update({ marketMaking: { halfSpreadBps: 9 } });
    store.savePreset("Wide MM");
    store.clonePreset("Wide MM", "Wide MM 2");
    store.loadPreset("Conservative");
    expect(store.get().marketMaking.halfSpreadBps).toBe(8);
    expect(store.get().risk.maxLeverage).toBe(3);
    expect(store.get().accounts["w01-pacifica"].mode).toBe("off");
    expect(store.get().venues.pacifica.liveEnabled).toBe(true);
    store.loadPreset("Wide MM 2");
    expect(store.get().marketMaking.halfSpreadBps).toBe(9);
    expect(() => store.deletePreset("Default")).toThrow(/Built-in/);
    expect(() => store.savePreset("conservative")).toThrow(/built-in/);
    store.deletePreset("Wide MM");
    expect(store.presets().map((p) => p.name)).toEqual(["Default", "Conservative", "Points farming", "REAL mainnet (tape-tested)", "Wide MM 2"]);
  });
});

describe("account overrides and the mode ladder", () => {
  it("overrides strategy/size, clamps leverage, and mode off deactivates", () => {
    const grid = acc.generateGrid(2, ["hyperliquid", "pacifica"]);
    store.update({ risk: { maxLeverage: 2 }, accounts: { "w01-hyperliquid": { strategy: "market_making", sizeUsd: 75 }, "w02-pacifica": { mode: "off" } } });
    const out = acc.resolveActive(ap.applyOverrides(grid, store.get()), new Set(["hyperliquid", "pacifica"]));
    const a = out.find((x) => x.id === "w01-hyperliquid")!;
    expect(a.strategy).toBe("market_making");
    expect(a.variant.sizeUsd).toBe(75);
    expect(out.every((x) => x.variant.leverage <= 2)).toBe(true);
    expect(out.find((x) => x.id === "w02-pacifica")).toMatchObject({ active: false, blockedReason: "mode: off" });
  });

  it("caps per venue from Settings and blocks venues without adapters", () => {
    store.update({ venues: { hyperliquid: { maxAccounts: 1 } } });
    const r = acc.resolveActive(acc.generateGrid(3, ["hyperliquid", "real"]), new Set(["hyperliquid"]));
    expect(r.filter((x) => x.venue === "hyperliquid" && x.active)).toHaveLength(1);
    expect(r.find((x) => x.venue === "hyperliquid" && !x.active)?.blockedReason).toMatch(/venue cap \(1\)/);
    expect(r.filter((x) => x.venue === "real").every((x) => x.blockedReason === "no adapter yet (manual)")).toBe(true);
  });

  it("keeps testnet and live accounts on paper and says which gate is closed", () => {
    expect(ap.effectiveMode("paper", "lighter")).toEqual({ requested: "paper", effective: "paper" });
    expect(ap.effectiveMode("testnet", "lighter").effective).toBe("paper");
    const live = ap.effectiveMode("live", "lighter");
    expect(live.effective).toBe("paper");
    expect(live.reason).toMatch(/LIVE_TRADING=true, DRY_RUN=false, lighter live-enabled/);
  });
});

describe("funding arb price-gap guard", () => {
  const m = (venue: string, markPx: number, fundingHourly: number) => ({ venue, symbol: "STRK", markPx, midPx: markPx, fundingHourly, fundingIntervalHours: 1, ts: 0 });
  it("never pairs two venues whose prices differ by more than the setting", () => {
    // Like the live STRK case from 2026-12-07 (6% gap between Backpack and Paradex), with the basis on our side.
    const opps = fa.scanFundingArb([m("paradex", 0.05238, 0.001), m("backpack", 0.04933, -0.0005)]);
    expect(opps[0].flags.some((f) => f.startsWith("price gap 6.2%"))).toBe(true);
    expect(opps[0].mode).toBeNull();
    store.update({ fundingArb: { maxPriceGapPct: 0.1, minLegOiUsd: 0, minHistoryHours: 0, noHistoryHaircut: 1 } });
    expect(fa.scanFundingArb([m("paradex", 0.05238, 0.001), m("backpack", 0.04933, -0.0005)])[0].mode).toBe("profit");
  });
});

describe("self-trade guard", () => {
  it("blocks the opposite side of another of Jay's accounts on the same venue, never an exit", () => {
    const desk = new eng.Desk([], store);
    desk.accounts = acc.resolveActive(acc.generateGrid(2, ["lighter", "pacifica"]));
    desk.ledger.applyFill({ idempotencyKey: "x", accountId: "w01-lighter", venue: "lighter", symbol: "BTC", side: "buy", sizeBase: 0.01, px: 90_000, feeUsd: 0, maker: false, ts: 0 });
    expect(desk.selfTradeConflict("w02-lighter", "lighter", "BTC", "sell", false)).toMatch(/w01-lighter is long BTC/);
    expect(desk.selfTradeConflict("w02-lighter", "lighter", "BTC", "buy", false)).toBeNull();
    expect(desk.selfTradeConflict("w02-pacifica", "pacifica", "BTC", "sell", false)).toBeNull(); // other venue is fine
    expect(desk.selfTradeConflict("w02-lighter", "lighter", "BTC", "sell", true)).toBeNull(); // exits always allowed

    desk.quotes.set("w01-pacifica", { symbol: "ETH", q: { bidPx: 1, askPx: 2, bidSize: 1, askSize: 1, fairPx: 1.5 } });
    expect(desk.selfTradeConflict("w02-pacifica", "pacifica", "ETH", "buy", false)).toMatch(/quoting ETH/);
    expect(desk.selfTradeConflict("w02-pacifica", "pacifica", "ETH", "buy", true)).toBeNull();
    expect(desk.quotes.has("w01-pacifica")).toBe(false); // quote pulled so the exit can't hit it
  });
});

describe("hedged-trade preflight", () => {
  it("rejects a pair when either leg would fail, before anything is sent", () => {
    store.update({ risk: { maxNotionalPerAccountUsd: 250 } });
    const desk = new eng.Desk([], store);
    desk.accounts = acc.resolveActive(acc.generateGrid(1, ["lighter", "backpack"]));
    const leg = (accountId: string, venue: string, side: "buy" | "sell", usd: number) => ({ accountId, venue, symbol: "WLFI", side, sizeBase: usd / 0.0073, px: 0.0073 });
    expect(desk.preflight([leg("w01-backpack", "backpack", "buy", 180), leg("w01-lighter", "lighter", "sell", 180)])).toBeNull();
    expect(desk.preflight([leg("w01-backpack", "backpack", "buy", 180), leg("w01-lighter", "lighter", "sell", 361)])).toMatch(/w01-lighter: notional cap/);
    expect(desk.ledger.book("w01-backpack").volumeUsd).toBe(0); // nothing executed
  });

  it("ignores markets without a price", () => {
    const m = (venue: string, markPx: number) => ({ venue, symbol: "CL", markPx, midPx: markPx, fundingHourly: venue === "a" ? 0.001 : 0, fundingIntervalHours: 1, ts: 0 });
    expect(fa.scanFundingArb([m("a", 0), m("b", 60)])).toHaveLength(0);
  });
});

describe("arb pairs survive a restart", () => {
  it("reloads open pairs, drops empty ones, and reconciles once", async () => {
    const store2 = await import("../src/store/store.js");
    const pair = (symbol: string) => ({ symbol, shortAcct: "w01-lighter", longAcct: "w01-pacifica", shortVenue: "lighter", longVenue: "pacifica", openedAt: 1 });
    store2.writeJson("pairs", { funding: [pair("WLFI"), pair("DEAD")], spread: [] });
    const desk = new eng.Desk([], store);
    expect(desk.fundingPairs.map((p) => p.symbol)).toEqual(["WLFI", "DEAD"]);
    desk.ledger.applyFill({ idempotencyKey: "p1", accountId: "w01-lighter", venue: "lighter", symbol: "WLFI", side: "sell", sizeBase: 100, px: 0.007, feeUsd: 0, maker: false, ts: 0 });
    await desk.reconcile([]);
    expect(desk.fundingPairs.map((p) => p.symbol)).toEqual(["WLFI"]); // DEAD had no position on either leg
    store2.writeJson("pairs", {});
  });
});

describe("compounding funding carry", () => {
  const mk = (venue: string, fundingHourly: number, oi = 1e7, vol = 1e7) => ({ venue, symbol: "SOL", markPx: 100, midPx: 100, fundingHourly, fundingIntervalHours: 1, ts: 0, openInterestUsd: oi, volume24hUsd: vol });
  it("ranks on the worst of now / 24h / 7d realized funding", async () => {
    const { FundingHistory } = await import("../src/strategies/fundingHistory.js");
    const h = new FundingHistory();
    const now = Date.now();
    for (let i = 24 * 7 - 1; i >= 0; i--) { h.record("lighter", "SOL", 0.0001, now - i * 3_600_000); h.record("pacifica", "SOL", 0, now - i * 3_600_000); }
    const [o] = fa.scanFundingArb([mk("lighter", 0.001), mk("pacifica", 0)], { history: h });
    expect(o.spreadHourly).toBeCloseTo(0.001);
    expect(o.rankHourly).toBeCloseTo(0.0001, 6); // the spike this hour doesn't count, the 7d average does
  });
  it("exposes the carry settings with safe defaults", () => {
    const s = store.get().fundingArb;
    expect(s.compound).toBe("on");
    expect(s.exitAfterHours).toBeGreaterThan(0);
    expect(s.maxOiSharePct).toBeLessThanOrEqual(0.05);
  });
});

describe("FSVO limit orders", () => {
  type Limit = { fsvoLimit: (a: AccountStatus, symbol: string, delta: number, markPx: number, reducing: boolean, why: string) => Promise<void> };
  const book = (bid: number, ask: number) => ({ venue: "lighter", symbol: "BTC", bids: [[bid, 10]] as [number, number][], asks: [[ask, 10]] as [number, number][], ts: 0 });
  it("rests at the touch, fills as maker when the book trades through, crosses after the timeout", async () => {
    const desk = new eng.Desk([], store);
    desk.accounts = acc.resolveActive(acc.generateGrid(1, ["lighter"]));
    const a = { ...desk.accounts[0], strategy: "fsvo" as const, variant: { ...desk.accounts[0].variant, orderStyle: "limit" as const } };
    const run = (d: { delta: number }) => (desk as unknown as Limit).fsvoLimit(a, "BTC", d.delta, 100, false, "test");
    desk.books = [book(99.9, 100.1)];
    await run({ delta: 1 });
    expect(desk.fsvoOrders.get(`${a.id}:BTC`)).toMatchObject({ side: "buy", px: 99.9 });
    expect(desk.ledger.position(a.id, "BTC").sizeBase).toBe(0); // nothing crossed
    desk.books = [book(99.7, 99.85)]; // ask came down through our bid
    desk.tickCount++;
    await run({ delta: 1 });
    expect(desk.ledger.position(a.id, "BTC").sizeBase).toBeCloseTo(1);
    expect(desk.ledger.book(a.id).makerVolumeUsd).toBeCloseTo(99.9);
    expect(desk.fsvoOrders.has(`${a.id}:BTC`)).toBe(false);

    // A sell that never fills gets re-pegged each tick, then crosses after the timeout.
    desk.books = [book(100, 100.2)];
    await run({ delta: -1 });
    for (let i = 0; i < 6; i++) { desk.tickCount++; desk.books = [book(100 + i * 0.01, 100.2 + i * 0.01)]; await run({ delta: -1 }); }
    expect(desk.ledger.position(a.id, "BTC").sizeBase).toBeCloseTo(0);
    expect(desk.fsvoOrders.has(`${a.id}:BTC`)).toBe(false);
  });
});
