import { VENUES } from "../config.js";
import type { Tick } from "../recorder/types.js";
import { computeQuotes, type MMParams } from "../strategies/marketMaker.js";
import type { BacktestCtx, Strategy } from "./engine.js";

/**
 * Cross-venue spread arb: when venue A's bid exceeds venue B's ask by more than fees + minNetBps,
 * buy B / sell A. Close both when mids converge. In points mode set minNetBps negative (pay to farm).
 */
export function spreadArbStrategy(o: { symbols: string[]; venues: string[]; notionalUsd: number; minNetBps: number; closeBps: number; cooldownMs: number }): Strategy {
  const open = new Map<string, { buyV: string; sellV: string; size: number; at: number }>();
  const lastTry = new Map<string, number>();
  return {
    name: `spread_arb(min ${o.minNetBps}bps)`,
    onTick(ctx: BacktestCtx, t: Tick) {
      if (t.k !== "book" && t.k !== "bbo") return;
      const s = t.s;
      if (!o.symbols.includes(s)) return;
      const pos = open.get(s);
      if (pos) {
        const mb = ctx.mid(pos.buyV, s), ms = ctx.mid(pos.sellV, s);
        if (mb && ms && ((ms - mb) / mb) * 1e4 <= o.closeBps) {
          open.delete(s);
          ctx.market({ venue: pos.buyV, symbol: s, side: "sell", sizeBase: Math.abs(ctx.position(pos.buyV, s)) || pos.size, tag: "close" });
          ctx.market({ venue: pos.sellV, symbol: s, side: "buy", sizeBase: Math.abs(ctx.position(pos.sellV, s)) || pos.size, tag: "close" });
        }
        return;
      }
      if (ctx.now - (lastTry.get(s) ?? 0) < o.cooldownMs) return;
      for (const buyV of o.venues) for (const sellV of o.venues) {
        if (buyV === sellV) continue;
        const bb = ctx.book(buyV, s), sb = ctx.book(sellV, s);
        const ask = bb?.asks[0]?.[0], bid = sb?.bids[0]?.[0];
        if (!ask || !bid) continue;
        const net = ((bid - ask) / ask) * 1e4 - ((VENUES[buyV]?.takerFee ?? 0.0005) + (VENUES[sellV]?.takerFee ?? 0.0005)) * 1e4;
        if (net < o.minNetBps) continue;
        lastTry.set(s, ctx.now);
        const size = o.notionalUsd / ask;
        open.set(s, { buyV, sellV, size, at: ctx.now });
        ctx.market({ venue: buyV, symbol: s, side: "buy", sizeBase: size, tag: "open" });
        if (ctx.legFails()) {
          // Hedge failed: unwind the first leg (also after latency, at whatever the price is then).
          ctx.market({ venue: buyV, symbol: s, side: "sell", sizeBase: size, tag: "unwind" });
          open.delete(s);
        } else ctx.market({ venue: sellV, symbol: s, side: "sell", sizeBase: size, tag: "open" });
        return;
      }
    },
    onEnd(ctx) {
      for (const [s, p] of open) {
        ctx.market({ venue: p.buyV, symbol: s, side: "sell", sizeBase: Math.abs(ctx.position(p.buyV, s)) || p.size, tag: "final" });
        ctx.market({ venue: p.sellV, symbol: s, side: "buy", sizeBase: Math.abs(ctx.position(p.sellV, s)) || p.size, tag: "final" });
      }
    },
  };
}

/** Market maker on one venue: re-quotes every requoteMs using the live desk's quoting logic; flattens at the end. */
export function mmStrategy(o: { venue: string; symbol: string; requoteMs: number; params: MMParams }): Strategy {
  let last = 0;
  return {
    name: `mm(${o.venue} ${o.symbol} ${o.params.halfSpreadBps}bps)`,
    onTick(ctx: BacktestCtx, t: Tick) {
      if (t.v !== o.venue || t.s !== o.symbol || (t.k !== "book" && t.k !== "bbo")) return;
      if (ctx.now - last < o.requoteMs) return;
      last = ctx.now;
      const b = ctx.book(o.venue, o.symbol);
      if (!b) { ctx.cancel("bid"); ctx.cancel("ask"); return; }
      const q = computeQuotes(b, ctx.position(o.venue, o.symbol), o.params);
      if (!q) return;
      q.bidSize > 0 ? ctx.quote("bid", { venue: o.venue, symbol: o.symbol, side: "buy", px: q.bidPx, sizeBase: q.bidSize }) : ctx.cancel("bid");
      q.askSize > 0 ? ctx.quote("ask", { venue: o.venue, symbol: o.symbol, side: "sell", px: q.askPx, sizeBase: q.askSize }) : ctx.cancel("ask");
    },
    onEnd(ctx) {
      ctx.cancel("bid"); ctx.cancel("ask");
      const p = ctx.position(o.venue, o.symbol);
      if (p) ctx.market({ venue: o.venue, symbol: o.symbol, side: p > 0 ? "sell" : "buy", sizeBase: Math.abs(p), tag: "flatten" });
    },
  };
}
