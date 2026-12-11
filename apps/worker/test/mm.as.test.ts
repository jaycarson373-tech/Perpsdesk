import { describe, expect, it } from "vitest";
import { Ledger } from "../src/exec/ledger.js";
import { computeQuotes, microprice, MMState, postSide, stepSide, type MMParams } from "../src/strategies/marketMaker.js";
import type { OrderBook } from "../src/types.js";

const bk = (bid: number, ask: number, bidSz = 1, askSz = 1, more: { bids?: [number, number][]; asks?: [number, number][] } = {}): OrderBook => ({
  venue: "pacifica", symbol: "ETH", bids: [[bid, bidSz], ...(more.bids ?? [])], asks: [[ask, askSz], ...(more.asks ?? [])], ts: 0,
});
const as: MMParams = { model: "as", halfSpreadBps: 2, inventorySkewBps: 0, fsvoBiasBps: 0, quoteSizeBase: 1, maxInventoryBase: 10, makerFeeBps: 1.5, gamma: 1, volMult: 1.5, toxicity: true, horizonTicks: 12 };

const stateFrom = (mids: number[]) => {
  const s = new MMState();
  for (const m of mids) s.update(bk(m - 0.01, m + 0.01));
  return s;
};

describe("as market maker", () => {
  it("fair value is the microprice: leans toward the thin side", () => {
    // Big bid, thin ask: price is about to tick up, fair sits near the ask.
    expect(microprice(bk(100, 100.1, 9, 1))).toBeCloseTo(100.09, 5);
  });

  it("widens the spread when the tape is volatile, never below fee + 1bp", () => {
    const calm = stateFrom([100, 100, 100.001, 100, 100.001, 100, 100.001]);
    const fast = stateFrom([100, 100.3, 99.8, 100.4, 99.7, 100.2, 99.9]);
    const qc = computeQuotes(bk(99.99, 100.01), 0, as, 0, calm)!;
    const qf = computeQuotes(bk(99.99, 100.01), 0, as, 0, fast)!;
    const half = (q: { bidPx: number; askPx: number; fairPx: number }) => ((q.askPx - q.bidPx) / 2 / q.fairPx) * 1e4;
    expect(half(qc)).toBeGreaterThanOrEqual(2.5 - 1e-9);
    expect(half(qf)).toBeGreaterThan(half(qc) * 5);
  });

  it("leans against inventory and shrinks the adding side", () => {
    const st = stateFrom([100, 100.05, 99.95, 100.05, 99.95, 100, 100.02]);
    const flat = computeQuotes(bk(99.99, 100.01), 0, as, 0, st)!;
    const long = computeQuotes(bk(99.99, 100.01), 5, as, 0, st)!;
    expect(long.fairPx).toBeLessThan(flat.fairPx);
    expect(long.bidSize).toBeCloseTo(0.5);
    expect(long.askSize).toBe(1);
  });

  it("pulls the side a fast run would pick off", () => {
    const st = stateFrom([100, 100.01, 100, 100.01, 100, 100.01, 100, 100.4, 100.8, 101.2]);
    const q = computeQuotes(bk(101.19, 101.21), 0, as, 0, st)!;
    expect(q.askSize).toBe(0); // running up: don't sell into it while flat
    expect(q.bidSize).toBeGreaterThan(0);
  });

  it("unloads heavy inventory at the touch", () => {
    const q = computeQuotes(bk(99.9, 100.1), 9, as, 0, stateFrom([100, 100, 100, 100, 100, 100]))!;
    expect(q.askPx).toBeLessThanOrEqual(100.1);
  });
});

describe("queue-position paper fills", () => {
  it("joins the back of the queue and fills once enough size has left ahead of us", () => {
    const b0 = bk(100, 100.1, 4, 4);
    let r = postSide(b0, "buy", 100, 1);
    expect(r.ahead).toBe(4);
    // ~4 left the level; half counts as trades -> ~2 still ahead of us, no fill.
    let st = stepSide(r, b0, bk(100, 100.1, 0.0001, 4));
    expect(st.filled).toBe(false);
    r = st.r;
    // Level refills then drains a lot: flow covers queue + our size.
    st = stepSide(r, bk(100, 100.1, 8, 4), bk(100, 100.1, 1, 4));
    expect(st.filled).toBe(true);
  });

  it("fills when the other side trades through, or the whole touch is taken", () => {
    const b0 = bk(100, 100.1, 5, 5);
    expect(stepSide(postSide(b0, "buy", 100, 1), b0, bk(99.9, 100)).filled).toBe(true);
    expect(stepSide(postSide(b0, "sell", 100.1, 1), b0, bk(100.1, 100.2, 1, 5)).filled).toBe(true);
    expect(stepSide(postSide(b0, "buy", 100, 1), b0, bk(99.95, 100.1, 5, 5)).filled).toBe(true);
  });

  it("does not fill a quote behind the touch on cancels elsewhere", () => {
    const b0 = bk(100, 100.1, 5, 5, { bids: [[99.9, 5]] });
    const r = postSide(b0, "buy", 99.9, 1);
    expect(r.ahead).toBe(10);
    expect(stepSide(r, b0, bk(100, 100.1, 4, 5, { bids: [[99.9, 5]] })).filled).toBe(false);
  });
});

describe("funding accrual timestamps", () => {
  it("stamps a position when opened and clears it when closed", () => {
    const l = new Ledger();
    l.applyFill({ idempotencyKey: "a", accountId: "x", venue: "v", symbol: "S", side: "sell", sizeBase: 1, px: 100, feeUsd: 0, maker: false, ts: 1000 });
    expect(l.position("x", "S").fundTs).toBe(1000);
    // Shorts receive positive funding; 2h at 0.01%/h on $100 = $0.02.
    expect(l.accrueFunding("x", "S", 100, 0.0001, 2)).toBeCloseTo(0.02);
    l.applyFill({ idempotencyKey: "b", accountId: "x", venue: "v", symbol: "S", side: "buy", sizeBase: 1, px: 100, feeUsd: 0, maker: false, ts: 2000 });
    expect(l.position("x", "S").fundTs).toBeUndefined();
  });
});
