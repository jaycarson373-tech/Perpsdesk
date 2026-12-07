import { randomUUID } from "node:crypto";
import { loadAccounts, resolveActive, type AccountStatus } from "./accounts/accounts.js";
import { CONFIG, type Timeframe } from "./config.js";
import { Ledger, type AccountBook } from "./exec/ledger.js";
import { paperExecute, paperMakerFill, type RiskContext } from "./exec/executor.js";
import { SignalBook } from "./fsvo/signals.js";
import { readJson, writeJson } from "./store/store.js";
import { execCost, type ExecCost } from "./strategies/execCost.js";
import { actionableFundingArb, scanFundingArb, type FundingArbOpportunity } from "./strategies/fundingArb.js";
import { FundingHistory } from "./strategies/fundingHistory.js";
import { computeQuotes, defaultMMParams, simulateFills, type Quotes } from "./strategies/marketMaker.js";
import { actionableSpreadArb, scanSpreadArb, type SpreadArbOpportunity } from "./strategies/spreadArb.js";
import type { MarketSnapshot, OrderBook, OrderIntent, Side, VenueAdapter } from "./types.js";

const FSVO_SYMBOLS = (process.env.FSVO_SYMBOLS ?? "BTC,ETH,SOL").split(",").map((s) => s.trim().toUpperCase());
const MAX_BOOK_SYMBOLS = Number(process.env.MAX_BOOK_SYMBOLS ?? 8);

interface FundingPair { symbol: string; shortAcct: string; longAcct: string; shortVenue: string; longVenue: string; openedAt: number }
interface SpreadPair { symbol: string; buyAcct: string; sellAcct: string; buyVenue: string; sellVenue: string; openedAt: number }

export class Desk {
  ledger = new Ledger();
  signals = new SignalBook();
  killSwitch = false;
  markets: MarketSnapshot[] = [];
  books: OrderBook[] = [];
  fundingOpps: FundingArbOpportunity[] = [];
  spreadOpps: SpreadArbOpportunity[] = [];
  accounts: AccountStatus[] = [];
  fundingPairs: FundingPair[] = [];
  spreadPairs: SpreadPair[] = [];
  quotes = new Map<string, { symbol: string; q: Quotes }>();
  events: { ts: number; msg: string }[] = [];
  errors: Record<string, string> = {};
  tickCount = 0;
  weekFeesStart = 0;
  fundingHistory = FundingHistory.fromJSON(readJson("funding_history", {}));

  constructor(private venues: VenueAdapter[]) {
    const saved = readJson<Record<string, AccountBook>>("ledger", {});
    for (const [k, v] of Object.entries(saved)) this.ledger.books.set(k, v);
  }

  log(msg: string) {
    this.events.unshift({ ts: Date.now(), msg });
    this.events.length = Math.min(this.events.length, 200);
  }

  private markOf(venue: string, symbol: string) {
    return this.markets.find((m) => m.venue === venue && m.symbol === symbol);
  }
  private bookOf(venue: string, symbol: string) {
    return this.books.find((b) => b.venue === venue && b.symbol === symbol);
  }
  private marksMap() {
    const m = new Map<string, number>();
    for (const s of this.markets) if (!m.has(s.symbol)) m.set(s.symbol, s.markPx);
    return m;
  }
  private riskCtx(): RiskContext {
    let fees = 0;
    for (const b of this.ledger.books.values()) fees += b.feesUsd;
    return { ledger: this.ledger, marks: this.marksMap(), killSwitch: this.killSwitch, weeklyFeesUsd: fees - this.weekFeesStart };
  }

  private async getBook(venue: string, symbol: string): Promise<OrderBook | undefined> {
    const cached = this.bookOf(venue, symbol);
    if (cached) return cached;
    const v = this.venues.find((x) => x.id === venue);
    if (!v) return undefined;
    try {
      const b = await v.fetchBook(symbol);
      this.books.push(b);
      return b;
    } catch (e) {
      this.errors[`${venue}:${symbol}`] = String(e);
      return undefined;
    }
  }

  private intent(accountId: string, venue: string, symbol: string, side: Side, sizeBase: number, strategy: OrderIntent["strategy"], reason: string, reduceOnly = false): OrderIntent {
    return { idempotencyKey: randomUUID(), accountId, venue, symbol, side, sizeBase, type: "market", strategy, reason, reduceOnly };
  }

  private async market(accountId: string, venue: string, symbol: string, side: Side, sizeBase: number, strategy: OrderIntent["strategy"], reason: string, reduceOnly = false) {
    const book = await this.getBook(venue, symbol);
    if (!book) return false;
    const r = paperExecute(this.intent(accountId, venue, symbol, side, sizeBase, strategy, reason, reduceOnly), book, this.riskCtx());
    if (!r.ok) { this.log(`✗ ${accountId} ${side} ${symbol}: ${r.reason}`); return false; }
    this.log(`✓ ${accountId} ${side} ${sizeBase.toPrecision(3)} ${symbol} @ ${r.fill!.px.toPrecision(6)} (${reason})`);
    return true;
  }

  async tick() {
    this.tickCount++;
    this.accounts = resolveActive(loadAccounts());
    const active = this.accounts.filter((a) => a.active);

    // 1. Market data
    const res = await Promise.allSettled(this.venues.map((v) => v.fetchMarkets()));
    this.markets = [];
    res.forEach((r, i) => {
      if (r.status === "fulfilled") { this.markets.push(...r.value); delete this.errors[this.venues[i].id]; }
      else this.errors[this.venues[i].id] = String(r.reason);
    });

    // 2. Previous MM quotes vs new books, before we refresh books
    const prevBooks = this.books;
    this.books = [];

    // 3. Record funding history, pre-rank, fetch books for the top symbols, then re-rank with execution costs
    const pre0 = scanFundingArb(this.markets, { history: this.fundingHistory });
    await this.seedHistory(pre0.slice(0, 20).map((o) => o.symbol));
    for (const m of this.markets) this.fundingHistory.record(m.venue, m.symbol, m.fundingHourly, m.ts);
    const pre = scanFundingArb(this.markets, { history: this.fundingHistory });
    const symbols = [...new Set([...FSVO_SYMBOLS, ...pre.map((o) => o.symbol)])].slice(0, MAX_BOOK_SYMBOLS);
    await Promise.all(this.venues.flatMap((v) => symbols.filter((s) => this.markOf(v.id, s)).map((s) => this.getBook(v.id, s))));
    const costs = new Map<string, ExecCost>();
    const legUsd = Number(process.env.FA_LEG_NOTIONAL_USD ?? 150);
    for (const b of this.books) { const c = execCost(b, legUsd); if (c) costs.set(`${b.venue}:${b.symbol}`, c); }
    this.fundingOpps = scanFundingArb(this.markets, { history: this.fundingHistory, costs });
    this.spreadOpps = scanSpreadArb(this.books);

    // 4. Funding accrual on open positions
    const hours = CONFIG.loopMs / 3_600_000;
    for (const a of this.accounts) {
      for (const sym of Object.keys(this.ledger.book(a.id).positions)) {
        const m = this.markOf(a.venue, sym);
        if (m) this.ledger.accrueFunding(a.id, sym, m.markPx, m.fundingHourly, hours);
      }
    }

    if (!this.killSwitch) {
      await this.runFundingArb(active);
      await this.runSpreadArb(active);
      this.runMarketMaking(active, prevBooks);
      await this.runFsvo(active);
    }

    writeJson("ledger", Object.fromEntries(this.ledger.books));
    if (this.tickCount % 12 === 0) writeJson("funding_history", this.fundingHistory.toJSON());
  }

  private seeded = new Map<string, number>(); // `${venue}:${symbol}` -> last seeded ts

  /** Pull up to 7 days of past funding from venues that expose it, so realized ranking works from the first tick. Re-seeds every 6h. */
  private async seedHistory(symbols: string[]) {
    if (CONFIG.mock) return;
    const now = Date.now();
    const jobs: Promise<void>[] = [];
    for (const v of this.venues) {
      if (!v.fetchFundingHistory) continue;
      for (const s of new Set(symbols)) {
        const k = `${v.id}:${s}`;
        if (!this.markOf(v.id, s) || now - (this.seeded.get(k) ?? 0) < 6 * 3_600_000) continue;
        this.seeded.set(k, now);
        jobs.push(v.fetchFundingHistory(s, 168).then((rows) => this.fundingHistory.seed(v.id, s, rows)).catch((e) => { this.errors[`history ${k}`] = String(e); }));
      }
    }
    await Promise.all(jobs);
  }

  /* ---------------- strategies ---------------- */

  private async runFundingArb(active: AccountStatus[]) {
    const fa = active.filter((a) => a.strategy === "funding_arb");
    const busy = new Set(this.fundingPairs.flatMap((p) => [p.shortAcct, p.longAcct]));

    // Close pairs whose spread has flipped / collapsed.
    for (const p of [...this.fundingPairs]) {
      const s = this.markOf(p.shortVenue, p.symbol), l = this.markOf(p.longVenue, p.symbol);
      if (!s || !l) continue;
      const rotate = CONFIG.points.rotateHours > 0 && Date.now() - p.openedAt > CONFIG.points.rotateHours * 3_600_000;
      const opp = this.fundingOpps.find((o) => o.symbol === p.symbol && o.shortVenue === p.shortVenue && o.longVenue === p.longVenue);
      const stillWorth = opp?.mode != null;
      const flipped = s.fundingHourly - l.fundingHourly <= 0;
      if ((flipped && !stillWorth) || rotate) {
        const sz = Math.abs(this.ledger.position(p.shortAcct, p.symbol).sizeBase);
        const lz = Math.abs(this.ledger.position(p.longAcct, p.symbol).sizeBase);
        if (sz) await this.market(p.shortAcct, p.shortVenue, p.symbol, "buy", sz, "funding_arb", rotate ? "close: points rotation" : "close: spread flipped", true);
        if (lz) await this.market(p.longAcct, p.longVenue, p.symbol, "sell", lz, "funding_arb", rotate ? "close: points rotation" : "close: spread flipped", true);
        this.fundingPairs = this.fundingPairs.filter((x) => x !== p);
        this.log(`funding arb closed ${p.symbol} ${p.shortVenue}/${p.longVenue}`);
      }
    }

    for (const o of actionableFundingArb(this.fundingOpps)) {
      if (this.fundingPairs.some((p) => p.symbol === o.symbol)) continue;
      // Prefer two legs on the same wallet.
      const shorts = fa.filter((a) => a.venue === o.shortVenue && !busy.has(a.id));
      const longs = fa.filter((a) => a.venue === o.longVenue && !busy.has(a.id));
      const pair = shorts.flatMap((s) => longs.map((l) => [s, l] as const)).sort((x, y) => Number(y[0].wallet === y[1].wallet) - Number(x[0].wallet === x[1].wallet))[0];
      if (!pair) continue;
      const [sa, la] = pair;
      const px = this.markOf(o.shortVenue, o.symbol)!.markPx;
      const size = Math.min(sa.variant.sizeUsd, la.variant.sizeUsd) * Math.min(sa.variant.leverage, la.variant.leverage) / px;
      const okS = await this.market(sa.id, o.shortVenue, o.symbol, "sell", size, "funding_arb", `open (${o.mode}): net APR ${(o.netApr * 100).toFixed(1)}%`);
      const okL = okS && (await this.market(la.id, o.longVenue, o.symbol, "buy", size, "funding_arb", `open (${o.mode}): net APR ${(o.netApr * 100).toFixed(1)}%`));
      if (okS && !okL) await this.market(sa.id, o.shortVenue, o.symbol, "buy", size, "funding_arb", "unwind: hedge leg failed", true);
      if (okS && okL) {
        this.fundingPairs.push({ symbol: o.symbol, shortAcct: sa.id, longAcct: la.id, shortVenue: o.shortVenue, longVenue: o.longVenue, openedAt: Date.now() });
        busy.add(sa.id).add(la.id);
      }
    }
  }

  private async runSpreadArb(active: AccountStatus[]) {
    const sa = active.filter((a) => a.strategy === "spread_arb");
    const busy = new Set(this.spreadPairs.flatMap((p) => [p.buyAcct, p.sellAcct]));

    for (const p of [...this.spreadPairs]) {
      const b = this.bookOf(p.buyVenue, p.symbol), s = this.bookOf(p.sellVenue, p.symbol);
      if (!b || !s) continue;
      const midB = (b.bids[0][0] + b.asks[0][0]) / 2, midS = (s.bids[0][0] + s.asks[0][0]) / 2;
      const convergedBps = ((midS - midB) / midB) * 1e4;
      if (convergedBps <= 1 || Date.now() - p.openedAt > 3_600_000) {
        const bz = Math.abs(this.ledger.position(p.buyAcct, p.symbol).sizeBase);
        const sz = Math.abs(this.ledger.position(p.sellAcct, p.symbol).sizeBase);
        if (bz) await this.market(p.buyAcct, p.buyVenue, p.symbol, "sell", bz, "spread_arb", "close: converged", true);
        if (sz) await this.market(p.sellAcct, p.sellVenue, p.symbol, "buy", sz, "spread_arb", "close: converged", true);
        this.spreadPairs = this.spreadPairs.filter((x) => x !== p);
      }
    }

    for (const o of actionableSpreadArb(this.spreadOpps)) {
      if (this.spreadPairs.some((p) => p.symbol === o.symbol)) continue;
      const buyer = sa.find((a) => a.venue === o.buyVenue && !busy.has(a.id));
      const seller = sa.find((a) => a.venue === o.sellVenue && !busy.has(a.id));
      if (!buyer || !seller) continue;
      const size = Math.min(o.maxSizeBase, (Math.min(buyer.variant.sizeUsd, seller.variant.sizeUsd) * buyer.variant.leverage) / o.buyPx);
      const ok1 = await this.market(buyer.id, o.buyVenue, o.symbol, "buy", size, "spread_arb", `open (${o.mode}): ${o.netBps.toFixed(1)} bps net`);
      const ok2 = ok1 && (await this.market(seller.id, o.sellVenue, o.symbol, "sell", size, "spread_arb", `open (${o.mode}): ${o.netBps.toFixed(1)} bps net`));
      if (ok1 && !ok2) await this.market(buyer.id, o.buyVenue, o.symbol, "sell", size, "spread_arb", "unwind: hedge leg failed", true);
      if (ok1 && ok2) { this.spreadPairs.push({ symbol: o.symbol, buyAcct: buyer.id, sellAcct: seller.id, buyVenue: o.buyVenue, sellVenue: o.sellVenue, openedAt: Date.now() }); busy.add(buyer.id).add(seller.id); }
    }
  }

  private runMarketMaking(active: AccountStatus[], prevBooks: OrderBook[]) {
    for (const a of active.filter((x) => x.strategy === "market_making")) {
      const prev = this.quotes.get(a.id);
      const ctx = this.riskCtx();
      if (prev) {
        const next = this.bookOf(a.venue, prev.symbol);
        if (next) {
          for (const f of simulateFills(prev.q, next)) {
            const r = paperMakerFill({ idempotencyKey: randomUUID(), accountId: a.id, venue: a.venue, symbol: prev.symbol, side: f.side, sizeBase: f.size, type: "limit", limitPx: f.px, strategy: "market_making", reason: "mm quote filled" }, f.px, ctx);
            this.log(r.ok ? `✓ ${a.id} MM ${f.side} ${prev.symbol} @ ${f.px.toPrecision(6)}` : `✗ ${a.id} MM fill blocked: ${r.reason}`);
          }
        }
      }
      // Quote the most liquid FSVO symbol available on this venue.
      const symbol = FSVO_SYMBOLS.find((s) => this.bookOf(a.venue, s));
      const book = symbol && this.bookOf(a.venue, symbol);
      if (!symbol || !book) continue;
      const mid = (book.bids[0][0] + book.asks[0][0]) / 2;
      const quoteSize = (a.variant.sizeUsd / 4) / mid;
      const p = defaultMMParams(quoteSize, (a.variant.sizeUsd * a.variant.leverage) / mid);
      const q = computeQuotes(book, this.ledger.position(a.id, symbol).sizeBase, p, this.signals.confluence(symbol).score);
      if (q) this.quotes.set(a.id, { symbol, q });
    }
    void prevBooks;
  }

  private async runFsvo(active: AccountStatus[]) {
    for (const a of active.filter((x) => x.strategy === "fsvo")) {
      for (const symbol of FSVO_SYMBOLS) {
        const m = this.markOf(a.venue, symbol);
        if (!m) continue;
        const tf = a.variant.timeframe ?? "confluence";
        let dir = 0;
        if (tf === "confluence") {
          const c = this.signals.confluence(symbol);
          dir = c.coverage >= 0.5 ? (c.score > 0.5 ? 1 : c.score < -0.5 ? -1 : 0) : 0;
        } else {
          const s = this.signals.get(symbol, tf as Timeframe);
          dir = s ? (s.signal === "long" ? 1 : s.signal === "short" ? -1 : 0) : 0;
        }
        const target = (dir * a.variant.sizeUsd * a.variant.leverage) / FSVO_SYMBOLS.length / m.markPx;
        const cur = this.ledger.position(a.id, symbol).sizeBase;
        const delta = target - cur;
        if (Math.abs(delta) * m.markPx < 5) continue; // ignore dust rebalances
        const reducing = Math.abs(target) < Math.abs(cur) && (target === 0 || Math.sign(target) === Math.sign(cur));
        await this.market(a.id, a.venue, symbol, delta > 0 ? "buy" : "sell", Math.abs(delta), "fsvo", `FSVO ${tf} -> ${dir > 0 ? "long" : dir < 0 ? "short" : "flat"}`, reducing);
      }
    }
  }

  /* ---------------- reporting ---------------- */

  snapshot() {
    const marks = this.marksMap();
    const accounts = this.accounts.map((a) => {
      const b = this.ledger.book(a.id);
      return {
        id: a.id, wallet: a.wallet, venue: a.venue, strategy: a.strategy, variant: a.variant, active: a.active, blockedReason: a.blockedReason,
        realizedPnlUsd: b.realizedPnlUsd, unrealizedPnlUsd: this.ledger.unrealized(a.id, marks), fundingUsd: b.fundingUsd, feesUsd: b.feesUsd,
        volumeUsd: b.volumeUsd, makerVolumeUsd: b.makerVolumeUsd, notionalUsd: this.ledger.notional(a.id, marks),
        positions: Object.entries(b.positions).filter(([, p]) => p.sizeBase).map(([symbol, p]) => ({ symbol, ...p })),
      };
    });
    const sum = (k: "realizedPnlUsd" | "unrealizedPnlUsd" | "fundingUsd" | "feesUsd" | "volumeUsd") => accounts.reduce((s, a) => s + a[k], 0);
    return {
      ts: Date.now(),
      mode: { mock: CONFIG.mock, liveTrading: CONFIG.liveTrading, dryRun: CONFIG.dryRun, killSwitch: this.killSwitch },
      totals: { realizedPnlUsd: sum("realizedPnlUsd"), unrealizedPnlUsd: sum("unrealizedPnlUsd"), fundingUsd: sum("fundingUsd"), feesUsd: sum("feesUsd"), volumeUsd: sum("volumeUsd"), activeAccounts: accounts.filter((a) => a.active).length, totalAccounts: accounts.length },
      fundingOpps: this.fundingOpps.slice(0, 30),
      spreadOpps: this.spreadOpps.slice(0, 30),
      fundingPairs: this.fundingPairs,
      spreadPairs: this.spreadPairs,
      fsvo: this.signals.matrix(),
      accounts,
      events: this.events.slice(0, 80),
      errors: this.errors,
    };
  }
}
