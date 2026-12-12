import { describe, expect, it } from "vitest";
import { applyOwnGuard, chunks, ownGuard, planWick, wickSizes, type WickCfg } from "../src/live/realMM.js";
import type { OrderBook } from "../src/types.js";

// ETH around 1445, book 1444.5 / 1445.0, REAL testnet-like rules.
const book: OrderBook = { venue: "real", symbol: "ETH-USDT-HL", bids: [[1444.5, 2], [1444.0, 5]], asks: [[1445.0, 2], [1445.5, 5]], ts: 0 };
const rules = { tick: 0.01, lot: 0.001, minUsd: 0 };
const cfg: WickCfg = { levelsBps: [15, 20, 25], sizeMults: [1, 1, 1], orderUsd: 9, maxPosUsd: 40, exitBps: 3, stopBps: 40, maxHoldMs: 120_000, maxOrderUsd: 25 };
const mark = 1444.75;

describe("REAL wick catcher", () => {
  it("flat: post-only ladder both sides at 15/20/25bp around mark, ~$9 each", () => {
    const { orders } = planWick(book, mark, { base: 0, openMark: mark, openedAt: 0 }, rules, cfg, 0);
    const buys = orders.filter((o) => o.side === "buy"), sells = orders.filter((o) => o.side === "sell");
    expect(buys).toHaveLength(3);
    expect(sells).toHaveLength(3);
    for (const o of orders) {
      expect(o.postOnly).toBe(true);
      expect(o.reduceOnly).toBe(false);
      expect(o.qty * o.px).toBeLessThanOrEqual(9);
      expect(o.qty * o.px).toBeGreaterThan(7);
    }
    expect(buys[0].px).toBeCloseTo(roundTo(mark * (1 - 15 / 1e4), "down"), 2);
    expect(sells[2].px).toBeCloseTo(roundTo(mark * (1 + 25 / 1e4), "up"), 2);
    expect(Math.max(...buys.map((o) => o.px))).toBeLessThan(1445.0); // never takes
    expect(Math.min(...sells.map((o) => o.px))).toBeGreaterThan(1444.5);
  });

  it("caps the ladder at max position", () => {
    const { orders } = planWick(book, mark, { base: 0, openMark: mark, openedAt: 0 }, rules, { ...cfg, maxPosUsd: 20 }, 0);
    expect(orders.filter((o) => o.side === "buy")).toHaveLength(2);
  });

  it("long after a wick down: rests a reduce-only exit at mark while the book is still away", () => {
    const wicked: OrderBook = { ...book, bids: [[1441.0, 1]], asks: [[1442.0, 1]] }; // book 20bp under mark
    const { orders, note } = planWick(wicked, mark, { base: 0.006, openMark: mark, openedAt: 0 }, rules, cfg, 10_000);
    const exit = orders.filter((o) => o.reduceOnly);
    expect(exit).toHaveLength(1);
    expect(exit[0].side).toBe("sell");
    expect(exit[0].postOnly).toBe(true);
    expect(exit[0].px).toBeCloseTo(1444.75, 2);
    expect(orders.some((o) => o.side === "buy" && !o.reduceOnly)).toBe(true); // still averaging in under the cap
    expect(orders.some((o) => o.side === "sell" && !o.reduceOnly)).toBe(false); // never flips
    expect(note).toMatch(/waiting/);
  });

  it("long and the book is back near mark: takes the exit at the best bid", () => {
    const { orders, note } = planWick(book, mark, { base: 0.006, openMark: mark, openedAt: 0 }, rules, cfg, 5_000);
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ side: "sell", px: 1444.5, qty: 0.006, postOnly: false, reduceOnly: true });
    expect(note).toMatch(/back near mark/);
  });

  it("time stop and adverse stop exit as taker, never worse than 2x stop from mark", () => {
    const thin: OrderBook = { ...book, bids: [[1400.0, 1]], asks: [[1401.0, 1]] };
    const held = planWick(thin, mark, { base: 0.006, openMark: mark, openedAt: 0 }, rules, cfg, 200_000);
    expect(held.note).toMatch(/held/);
    expect(held.orders[0].postOnly).toBe(false);
    expect(held.orders[0].px).toBeCloseTo(Math.floor(mark * (1 - 80 / 1e4) * 100) / 100, 2);
    const down: OrderBook = { ...book, bids: [[1425.0, 1]], asks: [[1426.0, 1]] }; // mark fell 1% and the book is under it
    const adverse = planWick(down, 1430, { base: 0.006, openMark: 1444.75, openedAt: 0 }, rules, cfg, 1_000);
    expect(adverse.note).toMatch(/against/);
  });

  it("short exits by buying", () => {
    const { orders } = planWick(book, mark, { base: -0.006, openMark: mark, openedAt: 0 }, rules, cfg, 1_000);
    expect(orders[0]).toMatchObject({ side: "buy", px: 1445.0, reduceOnly: true, postOnly: false });
  });

  it("splits a big exit under the signer's per-order cap", () => {
    const parts = chunks(0.05, 1445, 25, 0.001);
    expect(parts.reduce((a, b) => a + b, 0)).toBeCloseTo(0.05, 9);
    for (const q of parts) expect(q * 1445).toBeLessThan(25);
  });

  it("shares a market with Jay's other accounts but never prices an order that can match theirs", () => {
    const flat = planWick(book, mark, { base: 0, openMark: mark, openedAt: 0 }, rules, cfg, 0).orders;
    // Other account: resting buy at 1447 (above our lowest sell) and a sell at 1442 (below our highest buy).
    const g = ownGuard("m1", [
      { market_id: "m1", status: "Active", side: "Buy", price: "1447.00", conditional: null },
      { market_id: "m1", status: "Active", side: "Sell", price: "1442.00", conditional: null },
      { market_id: "m2", status: "Active", side: "Buy", price: "9999", conditional: null },
      { market_id: "m1", status: "Cancelled", side: "Sell", price: "1.00", conditional: null },
    ], mark, 100);
    expect(g.bidMax).toBe(1447);
    expect(g.askMin).toBe(1442);
    const safe = applyOwnGuard(flat, g, 0.01);
    for (const o of safe) {
      if (o.side === "sell") expect(o.px).toBeGreaterThan(1447);
      else expect(o.px).toBeLessThan(1442);
    }
    expect(safe.length).toBeLessThan(flat.length);
  });

  it("keeps off the side Jay's own position close would hit", () => {
    const g = ownGuard("m1", [], mark, 100, [{ market_id: "m1", size: "15", direction: "Short" }, { market_id: "m2", size: "1", direction: "Long" }]);
    expect(g.noSells).toBe(true);
    expect(g.noBuys).toBe(false);
  });

  it("switches off the side an own stop near mark would hit, but keeps exits (repriced clear of own orders)", () => {
    const g = ownGuard("m1", [{ market_id: "m1", status: "Pending", side: "Buy", price: null, conditional: { trigger_price: "1450.00" } }], mark, 100);
    expect(g.noSells).toBe(true);
    expect(g.noBuys).toBe(false);
    const flat = planWick(book, mark, { base: 0, openMark: mark, openedAt: 0 }, rules, cfg, 0).orders;
    expect(applyOwnGuard(flat, g, 0.01).every((o) => o.side === "buy")).toBe(true);
    const far = ownGuard("m1", [{ market_id: "m1", status: "Pending", side: "Buy", price: null, conditional: { trigger_price: "1500.00" } }], mark, 100);
    expect(far.noSells).toBe(false);
    const exit = planWick(book, mark, { base: 0.006, openMark: mark, openedAt: 0 }, rules, cfg, 5_000).orders; // sell 0.006 @ 1444.5 as taker
    const g2 = ownGuard("m1", [{ market_id: "m1", status: "Active", side: "Buy", price: "1444.60", conditional: null }], mark, 100);
    const fixed = applyOwnGuard(exit, { ...g2, noSells: true }, 0.01);
    expect(fixed).toHaveLength(1);
    expect(fixed[0].px).toBeCloseTo(1444.61, 2); // never at or under the other account's bid
  });
});

function roundTo(x: number, dir: "up" | "down") {
  return (dir === "up" ? Math.ceil(x * 100 - 1e-9) : Math.floor(x * 100 + 1e-9)) / 100;
}

describe("REAL wick equity sizing", () => {
  it("whole side = equity x X, split by mults, capped under the venue max position", () => {
    const c = { levelsBps: [15, 20, 25], sizeMults: [1, 2, 3] };
    expect(wickSizes(1000 * 300, c, 2_000_000)).toEqual({ orderUsd: 50_000, maxPosUsd: 300_000 });
    expect(wickSizes(12_000 * 300, c, 2_000_000)).toEqual({ orderUsd: 1_900_000 / 6, maxPosUsd: 1_900_000 });
    expect(wickSizes(600, c, 0).maxPosUsd).toBe(600);
  });
});

describe("REAL wick client order ids", () => {
  it("every order in a flat ladder has a distinct tag (buy and sell at the same level used to collide)", () => {
    const book: OrderBook = { venue: "real", symbol: "BTC-USDT-HL", bids: [[47_600, 5]], asks: [[47_601, 5]], ts: 0 };
    const cfg: WickCfg = { levelsBps: [15, 20, 25], sizeMults: [1, 2, 3], orderUsd: 50_000, maxPosUsd: 300_000, exitBps: 3, stopBps: 20, maxHoldMs: 120_000, maxOrderUsd: 2_000_000 };
    const { orders } = planWick(book, 47_600.5, { base: 0, openMark: 47_600.5, openedAt: 0 }, { tick: 0.1, lot: 0.0001, minUsd: 0 }, cfg, 0);
    expect(orders).toHaveLength(6);
    expect(new Set(orders.map((o) => o.tag)).size).toBe(6);
  });
});
