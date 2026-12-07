import { randomUUID } from "node:crypto";
import { VENUES } from "../config.js";
import { Ledger } from "../exec/ledger.js";
import type { Tick } from "../recorder/types.js";
import { walk } from "../strategies/execCost.js";
import type { Level, OrderBook, Side } from "../types.js";

/**
 * Pessimistic replay. "Reality is always worse", so every knob defaults to the worse side:
 * - orders execute against the book `latencyMs` AFTER the decision, not the book you decided on
 * - taker fees + walking the book + extra slippage
 * - a hedge leg can fail (legFailProb) and must be unwound at the then-current price
 * - resting quotes fill only when a trade prints THROUGH the price, and only for a share of that trade
 * - recorder gaps: books go stale, quotes are pulled, nothing trades until a fresh book arrives
 */
export interface BacktestParams {
  latencyMs: number;
  extraSlipBps: number;
  legFailProb: number;
  makerQueueShare: number; // fraction of a through-trade's size we assume we'd get
  staleBookMs: number; // book older than this is not tradeable
  seed: number;
}

export const PESSIMISTIC: BacktestParams = { latencyMs: 150, extraSlipBps: 1, legFailProb: 0.02, makerQueueShare: 0.3, staleBookMs: 3000, seed: 7 };

interface Pending { at: number; venue: string; symbol: string; side: Side; notionalUsd?: number; sizeBase?: number; tag: string; onFill?: (ok: boolean, px: number, size: number) => void }
interface Quote { venue: string; symbol: string; side: Side; px: number; sizeBase: number }

export class BacktestCtx {
  ledger = new Ledger();
  books = new Map<string, OrderBook>();
  now = 0;
  quotes = new Map<string, Quote>(); // id -> quote
  private pending: Pending[] = [];
  private stale = new Set<string>();
  private rnd: () => number;
  stats = { orders: 0, fills: 0, failedLegs: 0, makerFills: 0, volumeUsd: 0, feesUsd: 0, volumeByVenue: {} as Record<string, number> };
  equity: { t: number; v: number }[] = [];
  account = "bt";

  constructor(public p: BacktestParams) {
    let s = p.seed >>> 0;
    this.rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  }

  key = (v: string, s: string) => `${v}:${s}`;
  book(v: string, s: string): OrderBook | undefined {
    const b = this.books.get(this.key(v, s));
    if (!b || this.stale.has(this.key(v, s)) || this.now - b.ts > this.p.staleBookMs) return undefined;
    return b;
  }
  mid(v: string, s: string) { const b = this.book(v, s); return b?.bids[0] && b.asks[0] ? (b.bids[0][0] + b.asks[0][0]) / 2 : undefined; }
  position(v: string, s: string) { return this.ledger.position(this.acct(v), s).sizeBase; }
  private acct = (v: string) => `${this.account}-${v}`;

  /** Market order, executed after latency. Give notionalUsd or sizeBase. */
  market(o: Omit<Pending, "at">) { this.stats.orders++; this.pending.push({ ...o, at: this.now + this.p.latencyMs }); }

  quote(id: string, q: Quote) { this.quotes.set(id, q); }
  cancel(id: string) { this.quotes.delete(id); }

  /** Probability gate for hedge legs. */
  legFails() { const f = this.rnd() < this.p.legFailProb; if (f) this.stats.failedLegs++; return f; }

  private fill(venue: string, symbol: string, side: Side, sizeBase: number, px: number, maker: boolean) {
    const fee = sizeBase * px * (maker ? VENUES[venue]?.makerFee ?? 0.0002 : VENUES[venue]?.takerFee ?? 0.0005);
    this.ledger.applyFill({ idempotencyKey: randomUUID(), accountId: this.acct(venue), venue, symbol, side, sizeBase, px, feeUsd: fee, maker, ts: this.now });
    const n = sizeBase * px;
    this.stats.fills++; this.stats.volumeUsd += n; this.stats.feesUsd += fee;
    this.stats.volumeByVenue[venue] = (this.stats.volumeByVenue[venue] ?? 0) + n;
    if (maker) this.stats.makerFills++;
  }

  private runPending() {
    const due = this.pending.filter((o) => o.at <= this.now);
    if (!due.length) return;
    this.pending = this.pending.filter((o) => o.at > this.now);
    for (const o of due) {
      const b = this.book(o.venue, o.symbol);
      const levels: Level[] = o.side === "buy" ? b?.asks ?? [] : b?.bids ?? [];
      if (!levels.length) { o.onFill?.(false, NaN, 0); continue; }
      const notional = o.notionalUsd ?? (o.sizeBase ?? 0) * levels[0][0];
      const w = walk(levels, notional);
      if (!Number.isFinite(w.avgPx)) { o.onFill?.(false, NaN, 0); continue; }
      const slip = this.p.extraSlipBps / 1e4;
      const px = o.side === "buy" ? w.avgPx * (1 + slip) : w.avgPx * (1 - slip);
      const size = o.sizeBase ?? notional / px;
      this.fill(o.venue, o.symbol, o.side, size, px, false);
      o.onFill?.(true, px, size);
    }
  }

  private onTrade(t: Extract<Tick, { k: "trade" }>) {
    for (const [id, q] of this.quotes) {
      if (q.venue !== t.v || q.symbol !== t.s) continue;
      // Through, not at: a sell aggressor trading BELOW our bid means our bid was hit; buy aggressor ABOVE our ask.
      const hit = q.side === "buy" ? t.side === "sell" && t.px < q.px : t.side === "buy" && t.px > q.px;
      if (!hit) continue;
      const size = Math.min(q.sizeBase, t.sz * this.p.makerQueueShare);
      if (size <= 0) continue;
      this.fill(q.venue, q.symbol, q.side, size, q.px, true);
      q.sizeBase -= size;
      if (q.sizeBase <= 1e-12) this.quotes.delete(id);
    }
  }

  ingest(t: Tick) {
    this.now = t.t;
    this.runPending();
    const k = this.key(t.v, t.s);
    if (t.k === "gap") {
      this.stale.add(k);
      for (const [id, q] of this.quotes) if (this.key(q.venue, q.symbol) === k) this.quotes.delete(id);
    } else if (t.k === "book") {
      this.books.set(k, { venue: t.v, symbol: t.s, bids: t.b, asks: t.a, ts: t.t });
      this.stale.delete(k);
    } else if (t.k === "bbo") {
      const cur = this.books.get(k);
      // Only use bbo when we have no depth for this market; never overwrite a fresher depth snapshot's levels.
      if (!cur || t.t - cur.ts > 1000) this.books.set(k, { venue: t.v, symbol: t.s, bids: t.b, asks: t.a, ts: t.t });
      this.stale.delete(k);
    } else if (t.k === "trade") this.onTrade(t);
  }

  markToMarket(): number {
    let v = 0;
    for (const [acct, b] of this.ledger.books) {
      v += b.realizedPnlUsd - b.feesUsd;
      const venue = acct.slice(this.account.length + 1);
      for (const [sym, p] of Object.entries(b.positions)) {
        const m = this.mid(venue, sym) ?? this.books.get(this.key(venue, sym))?.bids[0]?.[0];
        if (m && p.sizeBase) v += p.sizeBase * (m - p.avgPx);
      }
    }
    return v;
  }
}

export interface Strategy { name: string; onTick(ctx: BacktestCtx, t: Tick): void; onEnd?(ctx: BacktestCtx): void }

export interface BacktestReport {
  strategy: string;
  params: BacktestParams;
  ticks: number;
  from: number;
  to: number;
  pnlUsd: number;
  feesUsd: number;
  volumeUsd: number;
  volumeByVenue: Record<string, number>;
  /** What it costs (positive) or earns (negative) per $1M of volume — THE points-farming metric. */
  costPer1mVolumeUsd: number;
  maxDrawdownUsd: number;
  orders: number;
  fills: number;
  makerFills: number;
  failedLegs: number;
  /** Mark-to-market equity sampled once a minute, downsampled to <= 500 points. */
  equity: { t: number; v: number }[];
}

function downsample<T>(xs: T[], max = 500): T[] {
  if (xs.length <= max) return xs;
  const step = xs.length / max;
  return Array.from({ length: max }, (_, i) => xs[Math.floor(i * step)]);
}

export function runBacktest(ticks: Tick[], strategy: Strategy, params: BacktestParams = PESSIMISTIC): BacktestReport {
  const ctx = new BacktestCtx(params);
  let peak = 0, maxDd = 0, lastEq = 0;
  for (const t of ticks) {
    ctx.ingest(t);
    strategy.onTick(ctx, t);
    if (t.t - lastEq >= 60_000) {
      lastEq = t.t;
      const v = ctx.markToMarket();
      ctx.equity.push({ t: t.t, v });
      peak = Math.max(peak, v);
      maxDd = Math.max(maxDd, peak - v);
    }
  }
  strategy.onEnd?.(ctx);
  // let any in-flight orders resolve
  if (ticks.length) { ctx.now = ticks[ticks.length - 1].t + params.latencyMs; (ctx as any).runPending(); }
  const pnl = ctx.markToMarket();
  return {
    strategy: strategy.name,
    params,
    ticks: ticks.length,
    from: ticks[0]?.t ?? 0,
    to: ticks[ticks.length - 1]?.t ?? 0,
    pnlUsd: pnl,
    feesUsd: ctx.stats.feesUsd,
    volumeUsd: ctx.stats.volumeUsd,
    volumeByVenue: ctx.stats.volumeByVenue,
    costPer1mVolumeUsd: ctx.stats.volumeUsd ? (-pnl / ctx.stats.volumeUsd) * 1e6 : 0,
    maxDrawdownUsd: maxDd,
    orders: ctx.stats.orders,
    fills: ctx.stats.fills,
    makerFills: ctx.stats.makerFills,
    failedLegs: ctx.stats.failedLegs,
    equity: downsample([...ctx.equity, ...(ticks.length ? [{ t: ticks[ticks.length - 1].t, v: pnl }] : [])]),
  };
}
