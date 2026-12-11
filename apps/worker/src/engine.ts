import { randomUUID } from "node:crypto";
import { loadAccounts, resolveActive, type AccountStatus } from "./accounts/accounts.js";
import { CONFIG, VENUES, type Timeframe } from "./config.js";
import { Ledger, type AccountBook } from "./exec/ledger.js";
import { checkRisk, paperExecute, paperMakerFill, type RiskContext } from "./exec/executor.js";
import { SignalBook } from "./fsvo/signals.js";
import { OptimizerController } from "./optimizer/controller.js";
import { allPoints, weekStart } from "./points/points.js";
import { applyOverrides, effectiveMode } from "./settings/apply.js";
import { SettingsStore } from "./settings/store.js";
import { readJson, writeJson } from "./store/store.js";
import { execCost, type ExecCost } from "./strategies/execCost.js";
import { actionableFundingArb, scanFundingArb, type FundingArbOpportunity } from "./strategies/fundingArb.js";
import { FundingHistory } from "./strategies/fundingHistory.js";
import { computeQuotes, defaultMMParams, simulateFills, type Quotes } from "./strategies/marketMaker.js";
import { actionableSpreadArb, BasisHistory, scanSpreadArb, type SpreadArbOpportunity } from "./strategies/spreadArb.js";
import type { MarketSnapshot, OrderBook, OrderIntent, Side, VenueAdapter } from "./types.js";

const fsvoSymbols = () => CONFIG.fsvo.symbols;

interface FundingPair { symbol: string; shortAcct: string; longAcct: string; shortVenue: string; longVenue: string; openedAt: number; negSince?: number }
interface SpreadPair { symbol: string; buyAcct: string; sellAcct: string; buyVenue: string; sellVenue: string; openedAt: number }

/** Ticks a FSVO limit order rests (re-pegged to the touch each tick) before it crosses instead. 6 x 5s = 30s. */
const FSVO_LIMIT_TICKS = Number(process.env.FSVO_LIMIT_TICKS ?? 6);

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
  basis = new BasisHistory();
  /** FSVO accounts with orderStyle "limit": one resting post-only order per account+symbol, at the touch. */
  fsvoOrders = new Map<string, { side: Side; sizeBase: number; px: number; placedTick: number; reducing: boolean }>();
  events: { ts: number; msg: string }[] = [];
  errors: Record<string, string> = {};
  tickCount = 0;
  weekFeesStart = 0;
  fundingHistory = FundingHistory.fromJSON(readJson("funding_history", {}));

  private pointsCache = { at: 0, byAccount: new Map<string, number>() };
  optimizer: OptimizerController;

  constructor(private venues: VenueAdapter[], public settings = new SettingsStore()) {
    this.optimizer = new OptimizerController(this.settings, () => this.snapshot().accounts, (m) => this.log(m));
    const saved = readJson<Record<string, AccountBook>>("ledger", {});
    for (const [k, v] of Object.entries(saved)) this.ledger.books.set(k, v);
    // Open arb pairs survive restarts; without this the desk re-entered on every boot on top of live legs.
    const pairs = readJson<{ funding?: FundingPair[]; spread?: SpreadPair[] }>("pairs", {});
    this.fundingPairs = pairs.funding ?? [];
    this.spreadPairs = pairs.spread ?? [];
  }

  /** Account equity now: capital + realized + unrealized + funding - fees. */
  private equityOf(a: { id: string; capitalUsd: number }) {
    const b = this.ledger.book(a.id);
    return a.capitalUsd + b.realizedPnlUsd + this.ledger.unrealized(a.id, this.marksMap()) + b.fundingUsd - b.feesUsd;
  }

  private reconciled = false;

  /**
   * Once per boot, before any arb strategy runs: drop pairs with no position left, and close arb legs that belong to
   * no known pair (orphans from a crash or an older build). FSVO / MM positions are left alone.
   */
  async reconcile(active: AccountStatus[]) {
    this.reconciled = true;
    const has = (acct: string, sym: string) => Math.abs(this.ledger.position(acct, sym).sizeBase) > 0;
    this.fundingPairs = this.fundingPairs.filter((p) => has(p.shortAcct, p.symbol) || has(p.longAcct, p.symbol));
    this.spreadPairs = this.spreadPairs.filter((p) => has(p.buyAcct, p.symbol) || has(p.sellAcct, p.symbol));
    const covered = new Set([
      ...this.fundingPairs.flatMap((p) => [`${p.shortAcct}:${p.symbol}`, `${p.longAcct}:${p.symbol}`]),
      ...this.spreadPairs.flatMap((p) => [`${p.buyAcct}:${p.symbol}`, `${p.sellAcct}:${p.symbol}`]),
    ]);
    for (const a of active) {
      if (a.strategy !== "funding_arb" && a.strategy !== "spread_arb") continue;
      for (const [sym, pos] of Object.entries(this.ledger.book(a.id).positions)) {
        if (!pos.sizeBase || covered.has(`${a.id}:${sym}`) || !this.markOf(a.venue, sym)) continue;
        const ok = await this.market(a.id, a.venue, sym, pos.sizeBase > 0 ? "sell" : "buy", Math.abs(pos.sizeBase), a.strategy, "reconcile: orphan leg (no open pair)", true);
        this.log(`${ok ? "closed" : "✗ could not close"} orphan ${a.id} ${sym}`);
      }
    }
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

  /** Venues switched on in Settings right now. */
  private liveVenues() {
    return this.venues.filter((v) => VENUES[v.id]?.enabled);
  }

  /**
   * Self-trade guard (BUILD_PLAN principle 4): an order is refused if another of Jay's accounts on the same venue
   * holds the opposite side of that symbol, or is quoting it (a resting MM quote could be hit by our own order).
   * Reduce-only exits are never blocked: the other account's quote on that symbol is pulled instead.
   */
  selfTradeConflict(accountId: string, venue: string, symbol: string, side: Side, reduceOnly: boolean): string | null {
    for (const a of this.accounts) {
      if (a.id === accountId || a.venue !== venue) continue;
      const q = this.quotes.get(a.id);
      if (q?.symbol === symbol) {
        if (reduceOnly) { this.quotes.delete(a.id); this.log(`pulled ${a.id} ${symbol} quotes so ${accountId} can exit`); continue; }
        return `self-trade guard: ${a.id} is quoting ${symbol} on ${venue}`;
      }
      if (reduceOnly) continue;
      const other = this.ledger.position(a.id, symbol).sizeBase;
      if ((side === "buy" && other < 0) || (side === "sell" && other > 0))
        return `self-trade guard: ${a.id} is ${other > 0 ? "long" : "short"} ${symbol} on ${venue}`;
    }
    return null;
  }

  /**
   * Checks every leg of a hedged trade against risk and the self-trade guard BEFORE the first leg is sent,
   * so a pair that can't complete is skipped instead of opened and unwound (paying fees twice) every tick.
   */
  preflight(legs: { accountId: string; venue: string; symbol: string; side: Side; sizeBase: number; px: number }[]): string | null {
    const ctx = this.riskCtx();
    for (const l of legs) {
      const why = this.selfTradeConflict(l.accountId, l.venue, l.symbol, l.side, false)
        ?? checkRisk(this.intent(l.accountId, l.venue, l.symbol, l.side, l.sizeBase, "funding_arb", "preflight"), l.px, ctx);
      if (why) return `${l.accountId}: ${why}`;
    }
    return null;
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
    const conflict = this.selfTradeConflict(accountId, venue, symbol, side, reduceOnly);
    if (conflict) { this.log(`✗ ${accountId} ${side} ${symbol}: ${conflict}`); return false; }
    const book = await this.getBook(venue, symbol);
    if (!book) return false;
    const r = paperExecute(this.intent(accountId, venue, symbol, side, sizeBase, strategy, reason, reduceOnly), book, this.riskCtx());
    if (!r.ok) { this.log(`✗ ${accountId} ${side} ${symbol}: ${r.reason}`); return false; }
    this.log(`✓ ${accountId} ${side} ${sizeBase.toPrecision(3)} ${symbol} @ ${r.fill!.px.toPrecision(6)} (${reason})`);
    return true;
  }

  async tick() {
    this.tickCount++;
    this.accounts = resolveActive(applyOverrides(loadAccounts(), this.settings.get()), new Set(this.venues.map((v) => v.id)));
    const active = this.accounts.filter((a) => a.active);
    const venues = this.liveVenues();

    // 1. Market data
    const res = await Promise.allSettled(venues.map((v) => v.fetchMarkets()));
    this.markets = [];
    res.forEach((r, i) => {
      if (r.status === "fulfilled") { this.markets.push(...r.value); delete this.errors[venues[i].id]; }
      else this.errors[venues[i].id] = String(r.reason);
    });

    // 2. Previous MM quotes vs new books, before we refresh books
    const prevBooks = this.books;
    this.books = [];

    // 3. Record funding history, pre-rank, fetch books for the top symbols, then re-rank with execution costs
    const pre0 = scanFundingArb(this.markets, { history: this.fundingHistory });
    // Seed history for pairs that could actually qualify (liquid, same contract); the raw top of the list is thin-market spikes.
    const seedable = pre0.filter((o) => !o.flags.some((f) => /^(thin OI|low volume|dead market|price gap)/.test(f)));
    await this.seedHistory([...new Set(seedable.map((o) => o.symbol))].slice(0, 40));
    for (const m of this.markets) this.fundingHistory.record(m.venue, m.symbol, m.fundingHourly, m.ts);
    const pre = scanFundingArb(this.markets, { history: this.fundingHistory });
    const symbols = [...new Set([...fsvoSymbols(), ...pre.map((o) => o.symbol)])].slice(0, CONFIG.desk.maxBookSymbols);
    await Promise.all(venues.flatMap((v) => symbols.filter((s) => this.markOf(v.id, s)).map((s) => this.getBook(v.id, s))));
    const costs = new Map<string, ExecCost>();
    const legUsd = CONFIG.fundingArb.legNotionalUsd;
    for (const b of this.books) { const c = execCost(b, legUsd); if (c) costs.set(`${b.venue}:${b.symbol}`, c); }
    this.fundingOpps = scanFundingArb(this.markets, { history: this.fundingHistory, costs });
    this.basis.record(this.books);
    this.spreadOpps = scanSpreadArb(this.books, { basis: this.basis, markets: this.markets });

    // 4. Funding accrual on open positions
    const hours = CONFIG.loopMs / 3_600_000;
    for (const a of this.accounts) {
      for (const sym of Object.keys(this.ledger.book(a.id).positions)) {
        const m = this.markOf(a.venue, sym);
        if (m) this.ledger.accrueFunding(a.id, sym, m.markPx, m.fundingHourly, hours);
      }
    }

    if (!this.killSwitch) {
      if (!this.reconciled) await this.reconcile(active);
      await this.runFundingArb(active);
      await this.runSpreadArb(active);
      this.runMarketMaking(active, prevBooks);
      await this.runFsvo(active);
    }

    writeJson("ledger", Object.fromEntries(this.ledger.books));
    writeJson("pairs", { funding: this.fundingPairs, spread: this.spreadPairs });
    if (this.tickCount % 12 === 0) writeJson("funding_history", this.fundingHistory.toJSON());
    if (this.tickCount % 60 === 0) this.optimizer.maybeRun();
  }

  private seeded = new Map<string, number>(); // `${venue}:${symbol}` -> last seeded ts

  /** Pull up to 7 days of past funding from venues that expose it, so realized ranking works from the first tick. Re-seeds every 6h. */
  private async seedHistory(symbols: string[]) {
    if (CONFIG.mock) return;
    const now = Date.now();
    const jobs: Promise<void>[] = [];
    for (const v of this.liveVenues()) {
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
      const against = s.fundingHourly - l.fundingHourly <= 0;
      if (against) p.negSince ??= Date.now();
      else p.negSince = undefined;
      // Funding is noisy: only exit once the spread has been against us for exitAfterHours AND the pair no longer qualifies.
      const flipped = against && Date.now() - (p.negSince ?? Date.now()) >= CONFIG.fundingArb.exitAfterHours * 3_600_000;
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
      if (this.fundingPairs.length >= CONFIG.fundingArb.maxPairs) break;
      if (this.fundingPairs.some((p) => p.symbol === o.symbol)) continue;
      // Prefer two legs on the same wallet.
      const shorts = fa.filter((a) => a.venue === o.shortVenue && !busy.has(a.id));
      const longs = fa.filter((a) => a.venue === o.longVenue && !busy.has(a.id));
      const pair = shorts.flatMap((s) => longs.map((l) => [s, l] as const)).sort((x, y) => Number(y[0].wallet === y[1].wallet) - Number(x[0].wallet === x[1].wallet))[0];
      if (!pair) continue;
      const [sa, la] = pair;
      const sm = this.markOf(o.shortVenue, o.symbol)!, lm = this.markOf(o.longVenue, o.symbol);
      const px = sm.markPx;
      const lev = Math.min(sa.variant.leverage, la.variant.leverage);
      // Compounding: size from current equity, so profits roll into bigger legs (and losses shrink them).
      const legUsd = CONFIG.fundingArb.compound === "on"
        ? Math.min(this.equityOf(sa), this.equityOf(la)) * CONFIG.fundingArb.allocPct * lev
        : Math.min(sa.variant.sizeUsd, la.variant.sizeUsd) * lev;
      // Liquidity gates: never a big share of either side's OI, never a market that barely trades.
      const oiCap = CONFIG.fundingArb.maxOiSharePct * Math.min(sm.openInterestUsd ?? Infinity, lm?.openInterestUsd ?? Infinity);
      if (legUsd > oiCap) continue;
      const vols = [sm.volume24hUsd, lm?.volume24hUsd].filter((v): v is number => v !== undefined);
      if (vols.some((v) => v < CONFIG.fundingArb.minVolume24hUsd)) continue;
      // Stay inside the per-account notional cap (risk limits always win over compounding).
      const legCapped = Math.min(legUsd, CONFIG.risk.maxNotionalPerAccountUsd * 0.98);
      if (!(legCapped > 0)) continue;
      const size = legCapped / px;
      const lpx = this.markOf(o.longVenue, o.symbol)?.markPx ?? px;
      if (this.preflight([{ accountId: sa.id, venue: o.shortVenue, symbol: o.symbol, side: "sell", sizeBase: size, px }, { accountId: la.id, venue: o.longVenue, symbol: o.symbol, side: "buy", sizeBase: size, px: lpx }])) continue;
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
      // Converged = back to this pair's NORMAL gap (not to zero: many venue pairs sit a steady few bps apart).
      const excessBps = ((midS - midB) / midB) * 1e4 - (this.basis.normal(p.symbol, p.buyVenue, p.sellVenue) ?? 0);
      const timedOut = Date.now() - p.openedAt > CONFIG.spreadArb.maxHoldMinutes * 60_000;
      if (excessBps <= CONFIG.spreadArb.closeAtBps || timedOut) {
        const why = timedOut ? `close: timed out (${excessBps.toFixed(1)} bps excess left)` : "close: converged to normal gap";
        const bz = Math.abs(this.ledger.position(p.buyAcct, p.symbol).sizeBase);
        const sz = Math.abs(this.ledger.position(p.sellAcct, p.symbol).sizeBase);
        if (bz) await this.market(p.buyAcct, p.buyVenue, p.symbol, "sell", bz, "spread_arb", why, true);
        if (sz) await this.market(p.sellAcct, p.sellVenue, p.symbol, "buy", sz, "spread_arb", why, true);
        this.spreadPairs = this.spreadPairs.filter((x) => x !== p);
      }
    }

    for (const o of actionableSpreadArb(this.spreadOpps)) {
      if (this.spreadPairs.some((p) => p.symbol === o.symbol)) continue;
      const buyer = sa.find((a) => a.venue === o.buyVenue && !busy.has(a.id));
      const seller = sa.find((a) => a.venue === o.sellVenue && !busy.has(a.id));
      if (!buyer || !seller) continue;
      const size = Math.min(o.maxSizeBase, (Math.min(buyer.variant.sizeUsd, seller.variant.sizeUsd) * buyer.variant.leverage) / o.buyPx);
      if (this.preflight([{ accountId: buyer.id, venue: o.buyVenue, symbol: o.symbol, side: "buy", sizeBase: size, px: o.buyPx }, { accountId: seller.id, venue: o.sellVenue, symbol: o.symbol, side: "sell", sizeBase: size, px: o.sellPx }])) continue;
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
      // Quote the first FSVZO symbol on this venue that no other account of Jay's is quoting or holding there
      // (two of our accounts quoting the same book could fill each other).
      const taken = (s: string) => this.accounts.some((o) => o.id !== a.id && o.venue === a.venue && (this.quotes.get(o.id)?.symbol === s || this.ledger.position(o.id, s).sizeBase !== 0));
      const symbol = fsvoSymbols().find((s) => this.bookOf(a.venue, s) && !taken(s));
      if (!symbol) this.quotes.delete(a.id);
      const book = symbol && this.bookOf(a.venue, symbol);
      if (!symbol || !book) continue;
      const mid = (book.bids[0][0] + book.asks[0][0]) / 2;
      const quoteSize = (a.variant.sizeUsd / 4) / mid;
      const p = defaultMMParams(quoteSize, (a.variant.sizeUsd * a.variant.leverage) / mid);
      if (a.variant.halfSpreadBps) p.halfSpreadBps = a.variant.halfSpreadBps;
      if (a.variant.skewBps !== undefined) p.inventorySkewBps = a.variant.skewBps;
      if (a.variant.biasBps !== undefined) p.fsvoBiasBps = a.variant.biasBps;
      const q = computeQuotes(book, this.ledger.position(a.id, symbol).sizeBase, p, this.signals.confluence(symbol).score);
      if (q) this.quotes.set(a.id, { symbol, q });
    }
    void prevBooks;
  }

  private async runFsvo(active: AccountStatus[]) {
    for (const a of active.filter((x) => x.strategy === "fsvo")) {
      for (const symbol of fsvoSymbols()) {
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
        // Higher-timeframe filter: only hold while the bigger trend agrees, flat otherwise.
        if (dir !== 0 && a.variant.htf) {
          const h = this.signals.get(symbol, a.variant.htf as Timeframe);
          const hd = h ? (h.signal === "long" ? 1 : h.signal === "short" ? -1 : 0) : 0;
          if (hd !== dir) dir = 0;
        }
        const target = (dir * a.variant.sizeUsd * a.variant.leverage) / fsvoSymbols().length / m.markPx;
        const cur = this.ledger.position(a.id, symbol).sizeBase;
        const delta = target - cur;
        const reducing = Math.abs(target) < Math.abs(cur) && (target === 0 || Math.sign(target) === Math.sign(cur));
        const why = `FSVO ${tf} -> ${dir > 0 ? "long" : dir < 0 ? "short" : "flat"}`;
        if (a.variant.orderStyle !== "limit") {
          if (Math.abs(delta) * m.markPx < 5) continue; // ignore dust rebalances
          await this.market(a.id, a.venue, symbol, delta > 0 ? "buy" : "sell", Math.abs(delta), "fsvo", why, reducing);
          continue;
        }
        await this.fsvoLimit(a, symbol, delta, m.markPx, reducing, why);
      }
    }
  }

  /**
   * Post-only at the touch instead of crossing: pays the maker fee and earns the half spread, at the cost of sometimes
   * not getting filled. Paper fill rule matches market making: the resting order fills when the next book trades
   * through it. Unfilled after FSVO_LIMIT_TICKS, it gives up and crosses, so a signal is never missed entirely.
   */
  private async fsvoLimit(a: AccountStatus, symbol: string, delta: number, markPx: number, reducing: boolean, why: string) {
    const key = `${a.id}:${symbol}`;
    const book = await this.getBook(a.venue, symbol);
    const bid = book?.bids[0]?.[0], ask = book?.asks[0]?.[0];
    const o = this.fsvoOrders.get(key);
    if (o && book && bid && ask) {
      const filled = o.side === "buy" ? ask <= o.px : bid >= o.px;
      if (filled) {
        this.fsvoOrders.delete(key);
        const conflict = this.selfTradeConflict(a.id, a.venue, symbol, o.side, o.reducing);
        const r = conflict ? { ok: false, reason: conflict } : paperMakerFill({ idempotencyKey: randomUUID(), accountId: a.id, venue: a.venue, symbol, side: o.side, sizeBase: o.sizeBase, type: "limit", limitPx: o.px, strategy: "fsvo", reason: `${why} (limit filled)`, reduceOnly: o.reducing }, o.px, this.riskCtx());
        this.log(r.ok ? `✓ ${a.id} FSVO limit ${o.side} ${symbol} @ ${o.px.toPrecision(6)}` : `✗ ${a.id} FSVO limit fill blocked: ${r.reason}`);
        return;
      }
    }
    if (Math.abs(delta) * markPx < 5) { this.fsvoOrders.delete(key); return; } // at target: cancel anything resting
    const side: Side = delta > 0 ? "buy" : "sell";
    if (o && o.side === side && this.tickCount - o.placedTick >= FSVO_LIMIT_TICKS) {
      this.fsvoOrders.delete(key);
      await this.market(a.id, a.venue, symbol, side, Math.abs(delta), "fsvo", `${why} (limit timed out, crossing)`, reducing);
      return;
    }
    if (!bid || !ask) return;
    // (Re)post at our side of the touch; keep the original placement tick while the side is unchanged.
    this.fsvoOrders.set(key, { side, sizeBase: Math.abs(delta), px: side === "buy" ? bid : ask, placedTick: o && o.side === side ? o.placedTick : this.tickCount, reducing });
  }

  /* ---------------- reporting ---------------- */

  /** Points entered for the current week, per account. Re-read at most every 30s. */
  private pointsThisWeek() {
    if (Date.now() - this.pointsCache.at > 30_000) {
      const wk = weekStart();
      const m = new Map<string, number>();
      for (const r of allPoints()) if (r.week === wk) m.set(r.accountId, (m.get(r.accountId) ?? 0) + r.points);
      this.pointsCache = { at: Date.now(), byAccount: m };
    }
    return this.pointsCache.byAccount;
  }

  snapshot() {
    const marks = this.marksMap();
    const pts = this.pointsThisWeek();
    const accounts = this.accounts.map((a) => {
      const b = this.ledger.book(a.id);
      const mode = effectiveMode(a.mode ?? "paper", a.venue);
      const unrealized = this.ledger.unrealized(a.id, marks);
      const net = b.realizedPnlUsd + unrealized + b.fundingUsd - b.feesUsd;
      const points = pts.get(a.id);
      return {
        id: a.id, wallet: a.wallet, venue: a.venue, strategy: a.strategy, variant: a.variant, active: a.active, blockedReason: a.blockedReason,
        mode: mode.requested, effectiveMode: a.active ? mode.effective : "off", modeReason: mode.reason,
        capitalUsd: a.capitalUsd, equityUsd: a.capitalUsd + net, dayPnlUsd: b.dayPnlUsd,
        pointsWeek: points ?? null,
        // Simple version until milestone 3's full breakdown: net trading cost / points. Negative = paid to farm.
        costPerPoint: points ? -net / points : null,
        quoting: this.quotes.get(a.id)?.symbol ?? null,
        realizedPnlUsd: b.realizedPnlUsd, unrealizedPnlUsd: unrealized, fundingUsd: b.fundingUsd, feesUsd: b.feesUsd,
        volumeUsd: b.volumeUsd, makerVolumeUsd: b.makerVolumeUsd, notionalUsd: this.ledger.notional(a.id, marks),
        positions: Object.entries(b.positions).filter(([, p]) => p.sizeBase).map(([symbol, p]) => ({ symbol, ...p })),
      };
    });
    const sum = (k: "realizedPnlUsd" | "unrealizedPnlUsd" | "fundingUsd" | "feesUsd" | "volumeUsd") => accounts.reduce((s, a) => s + a[k], 0);
    return {
      ts: Date.now(),
      mode: { mock: CONFIG.mock, liveTrading: CONFIG.liveTrading, dryRun: CONFIG.dryRun, killSwitch: this.killSwitch },
      venues: Object.values(VENUES).map((v) => ({
        id: v.id, enabled: v.enabled, hasAdapter: this.venues.some((x) => x.id === v.id), liveEnabled: !!v.liveEnabled, maxAccounts: v.maxAccountsConfirmed,
        markets: this.markets.filter((m) => m.venue === v.id).length, error: this.errors[v.id] ?? null,
      })),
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
