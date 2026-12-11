import { describe, expect, it } from "vitest";
import { MMState, type MMParams } from "../src/strategies/marketMaker.js";
import { bookWithoutOurs, fmt, needsRequote, planQuotes, roundDown, roundUp } from "../src/live/realMM.js";
import { summarizeReport } from "../src/live/realExec.js";
import type { OrderBook } from "../src/types.js";

const book: OrderBook = { venue: "real", symbol: "ETH-USDT", bids: [[1444.5, 2], [1444.0, 5]], asks: [[1445.0, 2], [1445.5, 5]], ts: 0 };
const rules = { tick: 0.01, lot: 0.001, minUsd: 0 };
const p = (mid: number): MMParams => ({
  model: "as", halfSpreadBps: 3, inventorySkewBps: 0, fsvoBiasBps: 0, quoteSizeBase: 11 / mid, maxInventoryBase: 40 / mid,
  makerFeeBps: 1.2, gamma: 1, volMult: 3, toxicity: true, horizonTicks: 12,
});
const cfg = { orderUsd: 11, maxPosUsd: 40 };

describe("REAL live MM", () => {
  it("rounds to tick and lot", () => {
    expect(roundDown(1444.567, 0.01)).toBeCloseTo(1444.56);
    expect(roundUp(1444.561, 0.01)).toBeCloseTo(1444.57);
    expect(fmt(0.0076, 0.001)).toBe("0.008");
    expect(fmt(1444.5, 0.01)).toBe("1444.50");
    expect(fmt(120, 10)).toBe("120");
  });

  it("quotes both sides, post-only safe, about $11 each", () => {
    const q = planQuotes(book, 0, rules, p(1444.75), cfg, new MMState(), 0);
    expect(q.bid && q.ask).toBeTruthy();
    expect(q.bid!.px).toBeLessThan(1445.0); // never crosses the ask
    expect(q.ask!.px).toBeGreaterThan(1444.5);
    expect(q.bid!.qty * q.bid!.px).toBeLessThanOrEqual(11);
    expect(q.bid!.qty * q.bid!.px).toBeGreaterThan(9);
    expect(q.bid!.reduceOnly || q.ask!.reduceOnly).toBe(false);
  });

  it("past the position cap only quotes the reducing side, reduce-only, no bigger than the position", () => {
    const long = 0.03; // ~$43 > $40 cap
    const q = planQuotes(book, long, rules, p(1444.75), cfg, new MMState(), 0);
    expect(q.bid).toBeUndefined();
    expect(q.ask?.reduceOnly).toBe(true);
    expect(q.ask!.qty).toBeLessThanOrEqual(long);
    const s = planQuotes(book, -long, rules, p(1444.75), cfg, new MMState(), 0);
    expect(s.ask).toBeUndefined();
    expect(s.bid?.reduceOnly).toBe(true);
  });

  it("respects a market minimum order value", () => {
    const q = planQuotes(book, 0, { ...rules, minUsd: 10 }, { ...p(1444.75) }, { orderUsd: 5, maxPosUsd: 40 }, new MMState(), 0);
    expect(q.bid!.qty * q.bid!.px).toBeGreaterThanOrEqual(10);
  });

  it("requotes only when something moved past tolerance", () => {
    const a = { bid: { px: 1444.0, qty: 0.007, reduceOnly: false }, ask: { px: 1445.5, qty: 0.007, reduceOnly: false } };
    expect(needsRequote(a, { ...a, note: "" }, 1)).toBe(false);
    expect(needsRequote(a, { bid: { ...a.bid, px: 1444.05 }, ask: a.ask, note: "" }, 1)).toBe(false); // 0.35bp
    expect(needsRequote(a, { bid: { ...a.bid, px: 1443.5 }, ask: a.ask, note: "" }, 1)).toBe(true);
    expect(needsRequote({ bid: a.bid }, { ...a, note: "" }, 1)).toBe(true); // ask filled -> repost
  });

  it("drops our own orders from the book", () => {
    const all = [
      { id: "1", side: "Buy" as const, price: "100", remaining_quantity: "1", status: "Active", type: "Limit", conditional: null },
      { id: "2", side: "Buy" as const, price: "101", remaining_quantity: "1", status: "Active", type: "Limit", conditional: null },
      { id: "3", side: "Sell" as const, price: "102", remaining_quantity: "1", status: "Active", type: "Limit", conditional: null },
    ];
    const b = bookWithoutOurs(all, [all[1]], "real", "X");
    expect(b.bids[0][0]).toBe(100);
    expect(b.asks[0][0]).toBe(102);
  });

  it("reads rejected orders out of a successful report", () => {
    const s = summarizeReport({
      success: true,
      receipts: [
        { submit_order_receipt: { order: { status: "Active", client_order_id: "b1" }, trades: [] } },
        { submit_order_receipt: { order: { status: "Rejected", client_order_id: "a1", error: "PostOnlyWouldTake" }, trades: [] } },
        { cancel_order_receipt: { orders: {} } },
      ],
    });
    expect(s.placed).toBe(1);
    expect(s.rejected[0]).toContain("PostOnlyWouldTake");
  });
});
