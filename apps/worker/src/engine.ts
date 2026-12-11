import { randomUUID } from "node:crypto";
import { loadAccounts, resolveActive, suiteOf, variantLabel, type AccountStatus } from "./accounts/accounts.js";
import { CONFIG, VENUES, type Timeframe, minHoldMs } from "./config.js";
import { Ledger, type AccountBook } from "./exec/ledger.js";
import { checkRisk, paperExecute, paperMakerFill, type RiskContext } from "./exec/executor.js";
import { SignalBook } from "./fsvo/signals.js";
import { SpecSignals, specBars, type FsvoSpec } from "./fsvo/specSignals.js";
import { OptimizerController } from "./optimizer/controller.js";
import { allPoints, weekStart } from "./points/points.js";
import { applyOverrides, effectiveMode } from "./settings/apply.js";
import { SettingsStore } from "./settings/store.js";
import { readJson, writeJson } from "./store/store.js";
import { execCost, type ExecCost } from "./strategies/execCost.js";
import { actionableFundingArb, scanFundingArb, type FundingArbOpportunity } from "./strategies/fundingArb.js";
import { FundingHistory } from "./strategies/fundingHistory.js";
import { computeQuotes, defaultMMParams, MMState, postSide, stepSide, type Quotes, type RestingSide } from "./strategies/marketMaker.js";
import { scanHedgedVolume, type HedgedVolumeOpp, type HvStyle } from "./strategies/hedgedVolume.js";
import { actionableSpreadArb, BasisHistory, scanSpreadArb, type SpreadArbOpportunity } from "./strategies/spreadArb.js";
import type { MarketSnapshot, OrderBook, OrderIntent, Side, VenueAdapter } from "./types.js";

const fsvoSymbols = () => CONFIG.fsvo.symbols;
const specBarsFetcher = specBars;

/** An account's own FSVO settings, if it carries them (grid100); otherwise it uses the shared SignalBook. */
export function fsvoSpecOf(a: { variant: { timeframe?: string; htf?: string; colour?: "dot" | "line"; fsvoLength?: number; harmonics?: number; confirm?: number; longOnly?: boolean } }): FsvoSpec | undefined {
  const v = a.variant;
  if (!v.colour || !v.timeframe || v.timeframe === "confluence") return undefined;
  return { tf: v.timeframe, htf: v.htf, colour: v.colour, length: v.fsvoLength ?? 14, harmonics: v.harmonics ?? 4, confirm: v.confirm ?? 1, longOnly: v.longOnly ?? false };
}

interface FundingPair { symbol: string; shortAcct: string; longAcct: string; shortVenue: string; longVenue: string; openedAt: number; negSince?: number }
interface HvPair { symbol: string; longAcct: string; shortAcct: string; longVenue: string; shortVenue: string; openedAt: number; holdMin: number; style: HvStyle; makerLeg?: "long" | "short"; estCostPer1m: number; entry?: "timer" | "basis"; entryExcessBps?: number }
type HvPending = HvPair & { phase: "open" | "close"; rest: RestingSide; placedAt: number; why?: string };
/** Estimated $ per $1M of desk volume for an opportunity held `holdMin` (scanned at 1h of funding). */
export const hvCostAt = (o: Pick<HedgedVolumeOpp, "feeBps" | "spreadBps" | "fundingBps">, holdMin: number) => (o.feeBps + o.spreadBps - (o.fundingBps * holdMin) / 60) * 25;
interface SpreadPair { symbol: string; buyAcct: string; sellAcct: string; buyVenue: string; sellVenue: string; openedAt: number }

/** Ticks a FSVO limit order rests (re-pegged to the touch each tick) before it crosses instead. 6 x 5s = 30s. */
const FSVO_LIMIT_TICKS = Number(process.env.FSVO_LIMIT_TICKS ?? 6);
/** Venues with no maker side (fills priced off other books), so a post-only leg can't rest there. */
const NO_MAKER_VENUES = new Set(["imperial"]);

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
  /** Hedged volume (Atoma model): open long/short pairs, resting maker legs, and the ranked cost-per-$1M scan. */
  hvPairs: HvPair[] = [];
  hvPending: HvPending[] = [];
  hvOpps: HedgedVolumeOpp[] = [];
  /** Each MM account's resting quotes: one bid and one ask, with our place in the queue. */
  quotes = new Map<string, { symbol: string; q: Quotes; bid?: RestingSide; ask?: RestingSide }>();
  /** Tape state (volatility, recent mids, last fill) per venue:symbol, for the "as" market maker. */
  mmState = new Map<string, MMState>();
  basis = new BasisHistory();
  /** FSVO accounts with orderStyle "limit": one resting post-only order per account+symbol, at the touch. */
  fsvoOrders = new Map<string, { side: Side; sizeBase: number; px: number; placedTick: number; reducing: boolean }>();
  /** Funding-arb entries resting post-only on one leg; the other leg is hedged at market the moment it fills. */
  fundingPending: (FundingPair & { makerLeg: "short" | "long"; rest: RestingSide; netApr: number })[] = [];
  /** FSVO trailing stops: best price since entry per account:symbol, and the direction we got stopped out of. */
  fsvoTrail = new Map<string, { best?: number; stoppedDir?: number }>();
  /** Per-account FSVO signals for accounts that carry their own indicator settings (the 100-strategy grid). */
  specSignals = new SpecSignals(specBarsFetcher, (m) => this.log(m));
  events: { ts: number; msg: string }[] = [];
  errors: Record<string, string> = {};
  tickCount = 0;
  weekFeesStart = 0;
  fundingHistory = FundingHistory.fromJSON(readJson("funding_history", {}));

  private hvSkipLog = new Map<string, number>();
  private badBooks = new Map<string, number>();
  private pointsCache = { at: 0, byAccount: new Map<string, number>() };
  optimizer: OptimizerController;

  constructor(private venues: VenueAdapter[], public settings = new SettingsStore()) {
    this.optimizer = new OptimizerController(this.settings, () => this.snapshot().accounts, (m) => this.log(m));
    const saved = readJson<Record<string, AccountBook>>("ledger", {});
    for (const [k, v] of Object.entries(saved)) this.ledger.books.set(k, v);
    // Open arb pairs survive restarts; without this the desk re-entered on every boot on top of live legs.
    const pairs = readJson<{ funding?: FundingPair[]; spread?: SpreadPair[]; hedged?: HvPair[] }>("pairs", {});
    this.fundingPairs = pairs.funding ?? [];
    this.spreadPairs = pairs.spread ?? [];
    this.hvPairs = pairs.hedged ?? [];
  }

  /** Account equity now: capital + realized + unrealized + funding - fees. */
  private equityOf(a: { id: string; venue: string; capitalUsd: number }) {
    const b = this.ledger.book(a.id);
    return a.capitalUsd + b.realizedPnlUsd + this.ledger.unrealized(a.id, this.marksFor(a.venue)) + b.fundingUsd - b.feesUsd;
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
    this.hvPairs = this.hvPairs.filter((p) => has(p.longAcct, p.symbol) || has(p.shortAcct, p.symbol));
    const covered = new Set([
      ...this.hvPairs.flatMap((p) => [`${p.longAcct}:${p.symbol}`, `${p.shortAcct}:${p.symbol}`]),
      ...this.fundingPairs.flatMap((p) => [`${p.shortAcct}:${p.symbol}`, `${p.longAcct}:${p.symbol}`]),
      ...this.spreadPairs.flatMap((p) => [`${p.buyAcct}:${p.symbol}`, `${p.sellAcct}:${p.symbol}`]),
    ]);
    for (const a of active) {
      if (a.strategy !== "funding_arb" && a.strategy !== "spread_arb" && a.strategy !== "hedged_volume") continue;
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
  /** Marks from the account's own venue first (legs of one symbol on two venues differ by the basis), any venue as fallback. */
  private marksFor(venue: string) {
    const m = this.marksMap();
    for (const s of this.markets) if (s.venue === venue) m.set(s.symbol, s.markPx);
    return m;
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

  /**
   * One FSVO coin per account per venue. Your rule is that no two of your accounts on a venue ever hold opposite sides,
   * so FSVO setups on different timeframes can't share a coin there (the first one in would block the rest). Coins
   * rotate by venue so every setup gets tested on different coins across the grid. Market makers take what is left.
   */
  fsvoAssignment(): Map<string, string> {
    const out = new Map<string, string>();
    const venueIds = [...new Set(this.accounts.map((a) => a.venue))].sort();
    for (const [vi, venue] of venueIds.entries()) {
      const syms = fsvoSymbols().filter((s) => this.markOf(venue, s));
      const accts = this.accounts.filter((a) => a.active && a.strategy === "fsvo" && a.venue === venue).sort((x, y) => x.id.localeCompare(y.id));
      accts.forEach((a, i) => { if (i < syms.length) out.set(a.id, syms[(i + vi) % syms.length]); });
    }
    return out;
  }

  /** Venues switched on in Settings right now. */
  private liveVenues() {
    return this.venues.filter((v) => VENUES[v.id]?.enabled);
  }

  /**
   * Self-trade guard (BUILD_PLAN principle 4): an order is refused if another of Jay's accounts on the same venue
   * holds the opposite side of that symbol. A resting MM quote on the symbol is cancelled first (what a coordinated desk
   * does before sending), so our own order can never trade against it; the MM requotes next tick.
   */
  selfTradeConflict(accountId: string, venue: string, symbol: string, side: Side, reduceOnly: boolean): string | null {
    for (const a of this.accounts) {
      if (a.id === accountId || a.venue !== venue) continue;
      const q = this.quotes.get(a.id);
      if (q?.symbol === symbol) { this.quotes.delete(a.id); this.log(`pulled ${a.id} ${symbol} quotes so ${accountId} can trade`); }
      // A resting post-only leg of another of Jay's accounts on this venue counts too: we could fill against it.
      const rest = this.restingLegs().find((r) => r.accountId === a.id && r.symbol === symbol && r.side !== side);
      if (rest) return `self-trade guard: ${a.id} is resting a ${rest.side} on ${symbol} on ${venue}`;
      if (reduceOnly) continue;
      const other = this.ledger.position(a.id, symbol).sizeBase;
      if ((side === "buy" && other < 0) || (side === "sell" && other > 0))
        return `self-trade guard: ${a.id} is ${other > 0 ? "long" : "short"} ${symbol} on ${venue}`;
    }
    return null;
  }

  /** Post-only legs resting right now (funding-arb entries and hedged-volume opens/closes), per account. */
  private restingLegs(): { accountId: string; symbol: string; side: Side }[] {
    return [
      ...this.fundingPending.map((p) => ({ accountId: p.makerLeg === "short" ? p.shortAcct : p.longAcct, symbol: p.symbol, side: p.rest.side })),
      ...this.hvPending.map((p) => ({ accountId: p.makerLeg === "short" ? p.shortAcct : p.longAcct, symbol: p.symbol, side: p.rest.side })),
    ];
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
    const key = `${venue}:${symbol}`;
    if ((this.badBooks.get(key) ?? 0) > Date.now()) return undefined;
    try {
      const b = await v.fetchBook(symbol);
      this.books.push(b);
      return b;
    } catch (e) {
      this.errors[key] = String(e);
      // A 4xx other than 429 (e.g. Imperial 400 on BABY) won't fix itself next tick: skip that book for 30 min.
      const st = (e as { status?: number }).status ?? Number(/HTTP (\d{3})/.exec(String(e))?.[1]);
      if (st >= 400 && st < 500 && st !== 429) this.badBooks.set(key, Date.now() + 30 * 60_000);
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
    const nBooks = this.books.length;
    await this.scanHedged(active);
    // Books the hedged-volume scan fetched arrived after the basis record above; record them too so their normal gap builds.
    this.basis.record(this.books.slice(nBooks));

    // 4. Funding accrual on open positions, by wall time since the last accrual. A paper desk that was down for an hour
    // still held its legs for that hour; the gap is paid at the recorded average rate (venue history fills the gap).
    const now = Date.now();
    for (const a of this.accounts) {
      for (const [sym, pos] of Object.entries(this.ledger.book(a.id).positions)) {
        if (!pos.sizeBase) continue;
        const m = this.markOf(a.venue, sym);
        if (!m) continue;
        const last = pos.fundTs ?? now - CONFIG.loopMs;
        const hours = Math.min(Math.max(0, now - last) / 3_600_000, 24);
        const gapRate = hours > 0.1 ? this.fundingHistory.avg(a.venue, sym, now - last, now)?.hourly : undefined;
        this.ledger.accrueFunding(a.id, sym, m.markPx, gapRate ?? m.fundingHourly, hours);
        pos.fundTs = now;
      }
    }

    if (!this.killSwitch) {
      if (!this.reconciled) await this.reconcile(active);
      await this.runFundingArb(active, prevBooks);
      await this.runSpreadArb(active);
      await this.runHedgedVolume(active, prevBooks);
      this.runMarketMaking(active, prevBooks);
      await this.runFsvo(active);
    }

    writeJson("ledger", Object.fromEntries(this.ledger.books));
    writeJson("pairs", { funding: this.fundingPairs, spread: this.spreadPairs, hedged: this.hvPairs });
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

  private async runFundingArb(active: AccountStatus[], prevBooks: OrderBook[] = []) {
    const fa = active.filter((a) => a.strategy === "funding_arb");
    const busy = new Set([...this.fundingPairs, ...this.fundingPending].flatMap((p) => [p.shortAcct, p.longAcct]));
    await this.workFundingPending(prevBooks);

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
      const exitH = this.accounts.find((x) => x.id === p.shortAcct)?.variant.exitAfterHours ?? CONFIG.fundingArb.exitAfterHours;
      const flipped = against && Date.now() - (p.negSince ?? Date.now()) >= exitH * 3_600_000;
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
      if (this.fundingPairs.length + this.fundingPending.length >= CONFIG.fundingArb.maxPairs) break;
      if ([...this.fundingPairs, ...this.fundingPending].some((p) => p.symbol === o.symbol)) continue;
      // Prefer two legs on the same wallet.
      // Each account has its own bar: it only takes pairs paying at least its minNetApr.
      const takes = (a: AccountStatus) => o.netApr >= (a.variant.minNetApr ?? -Infinity);
      const shorts = fa.filter((a) => a.venue === o.shortVenue && !busy.has(a.id) && takes(a));
      const longs = fa.filter((a) => a.venue === o.longVenue && !busy.has(a.id) && takes(a));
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
      // Maker entry: rest post-only on the leg whose taker fee is higher (that is where the saving is), hedge on fill.
      if ((sa.variant.entry ?? "taker") === "maker") {
        const fee = (v: string) => (NO_MAKER_VENUES.has(v) ? -1 : VENUES[v]?.takerFee ?? 0);
        const makerLeg: "short" | "long" = fee(o.shortVenue) >= fee(o.longVenue) ? "short" : "long";
        const mv = makerLeg === "short" ? o.shortVenue : o.longVenue;
        const book = fee(mv) >= 0 ? await this.getBook(mv, o.symbol) : undefined;
        if (book?.bids[0] && book.asks[0]) {
          const rest = makerLeg === "short" ? postSide(book, "sell", book.asks[0][0], size) : postSide(book, "buy", book.bids[0][0], size);
          this.fundingPending.push({ symbol: o.symbol, shortAcct: sa.id, longAcct: la.id, shortVenue: o.shortVenue, longVenue: o.longVenue, openedAt: Date.now(), makerLeg, rest, netApr: o.netApr });
          busy.add(sa.id).add(la.id);
          this.log(`funding arb ${o.symbol}: resting ${makerLeg} leg post-only on ${mv} @ ${rest.px.toPrecision(6)}`);
          continue;
        }
      }
      const okS = await this.market(sa.id, o.shortVenue, o.symbol, "sell", size, "funding_arb", `open (${o.mode}): net APR ${(o.netApr * 100).toFixed(1)}%`);
      const okL = okS && (await this.market(la.id, o.longVenue, o.symbol, "buy", size, "funding_arb", `open (${o.mode}): net APR ${(o.netApr * 100).toFixed(1)}%`));
      if (okS && !okL) await this.market(sa.id, o.shortVenue, o.symbol, "buy", size, "funding_arb", "unwind: hedge leg failed", true);
      if (okS && okL) {
        this.fundingPairs.push({ symbol: o.symbol, shortAcct: sa.id, longAcct: la.id, shortVenue: o.shortVenue, longVenue: o.longVenue, openedAt: Date.now() });
        busy.add(sa.id).add(la.id);
      }
    }
  }

  /**
   * Resting funding-arb entries: re-peg to the touch when it moves, cancel when the pair stops qualifying, and on a
   * fill hedge the other leg at market (unwinding the filled leg if the hedge is refused).
   */
  private async workFundingPending(prevBooks: OrderBook[]) {
    for (const p of [...this.fundingPending]) {
      const mv = p.makerLeg === "short" ? p.shortVenue : p.longVenue;
      const macct = p.makerLeg === "short" ? p.shortAcct : p.longAcct;
      const prev = prevBooks.find((b) => b.venue === mv && b.symbol === p.symbol), next = await this.getBook(mv, p.symbol);
      const drop = () => { this.fundingPending = this.fundingPending.filter((x) => x !== p); };
      const opp = this.fundingOpps.find((o) => o.symbol === p.symbol && o.shortVenue === p.shortVenue && o.longVenue === p.longVenue);
      if (!opp || opp.mode == null) { drop(); this.log(`funding arb ${p.symbol}: resting entry cancelled (no longer qualifies)`); continue; }
      if (!prev || !next?.bids[0] || !next.asks[0]) continue;
      const st = stepSide(p.rest, prev, next);
      if (!st.filled) {
        const touch = p.makerLeg === "short" ? next.asks[0][0] : next.bids[0][0];
        p.rest = touch === st.r.px ? st.r : postSide(next, st.r.side, touch, st.r.size);
        continue;
      }
      drop();
      const why = `open (${opp.mode}, maker leg): net APR ${(p.netApr * 100).toFixed(1)}%`;
      const conflict = this.selfTradeConflict(macct, mv, p.symbol, p.rest.side, false);
      const r = conflict ? { ok: false, reason: conflict } : paperMakerFill({ idempotencyKey: randomUUID(), accountId: macct, venue: mv, symbol: p.symbol, side: p.rest.side, sizeBase: p.rest.size, type: "limit", limitPx: p.rest.px, strategy: "funding_arb", reason: why }, p.rest.px, this.riskCtx());
      if (!r.ok) { this.log(`✗ ${macct} funding arb maker fill blocked: ${r.reason}`); continue; }
      this.log(`✓ ${macct} ${p.rest.side} ${p.symbol} @ ${p.rest.px.toPrecision(6)} (${why})`);
      const [hacct, hv, hside] = p.makerLeg === "short" ? [p.longAcct, p.longVenue, "buy" as Side] : [p.shortAcct, p.shortVenue, "sell" as Side];
      const ok = await this.market(hacct, hv, p.symbol, hside, p.rest.size, "funding_arb", `${why} (hedge)`);
      if (!ok) { await this.market(macct, mv, p.symbol, p.rest.side === "buy" ? "sell" : "buy", p.rest.size, "funding_arb", "unwind: hedge leg failed", true); continue; }
      this.fundingPairs.push({ symbol: p.symbol, shortAcct: p.shortAcct, longAcct: p.longAcct, shortVenue: p.shortVenue, longVenue: p.longVenue, openedAt: Date.now() });
    }
  }

  /**
   * Hedged volume scan: coins listed on 2+ of the venues our hedged-volume accounts are on, most liquid first, plus any
   * coin we already hold. One book per venue per coin, costs at the largest leg size, then every venue pair ranked by
   * cost per $1M (strategies/hedgedVolume.ts).
   */
  private async scanHedged(active: AccountStatus[]) {
    const hv = active.filter((a) => a.strategy === "hedged_volume");
    if (!hv.length) { this.hvOpps = []; return; }
    const venues = new Set(hv.map((a) => a.venue));
    const ms = this.markets.filter((m) => venues.has(m.venue));
    const by = new Map<string, MarketSnapshot[]>();
    for (const m of ms) (by.get(m.symbol) ?? by.set(m.symbol, []).get(m.symbol)!).push(m);
    const topFor = (vs: Set<string>, n: number) => [...by.entries()]
      .map(([s, xs]) => [s, xs.filter((m) => vs.has(m.venue))] as const).filter(([, xs]) => xs.length >= 2)
      .map(([s, xs]) => ({ s, v2: xs.map((m) => m.volume24hUsd ?? 0).sort((a, b) => b - a)[1] }))
      .sort((a, b) => b.v2 - a.v2).slice(0, n).map((x) => x.s);
    const top = topFor(venues, CONFIG.hedgedVolume.maxSymbols);
    // Each pairing group (e.g. the REAL main + its Lighter hedge) gets its own shortlist, or the RWA names crowd it out.
    for (const g of new Set(hv.map((a) => a.variant.hvGroup).filter((x): x is string => !!x)))
      top.push(...topFor(new Set(hv.filter((a) => a.variant.hvGroup === g).map((a) => a.venue)), CONFIG.hedgedVolume.maxSymbols));
    const want = new Set([...top, ...this.hvPairs.map((p) => p.symbol), ...this.hvPending.map((p) => p.symbol)]);
    await Promise.all(ms.filter((m) => want.has(m.symbol)).map((m) => this.getBook(m.venue, m.symbol)));
    const legUsd = Math.max(...hv.map((a) => a.variant.sizeUsd * a.variant.leverage));
    const costs = new Map<string, ExecCost>();
    for (const b of this.books) if (venues.has(b.venue) && want.has(b.symbol)) { const c = execCost(b, legUsd); if (c) costs.set(`${b.venue}:${b.symbol}`, c); }
    const basisMode = hv.some((a) => a.variant.hvEntry === "basis");
    this.hvOpps = scanHedgedVolume(ms.filter((m) => want.has(m.symbol)), { costs, holdHours: 1, legUsd, noMaker: NO_MAKER_VENUES, minVolume24hUsd: CONFIG.hedgedVolume.minVolume24hUsd, bothDirections: basisMode });
    for (const o of this.hvOpps) o.excessBps = this.hvExcess(o.symbol, o.longVenue, o.shortVenue);
    // Cheapest first after counting a stretched gap as edge we get back (basis entries).
    const eff = (o: HedgedVolumeOpp) => o.costPer1m - Math.max(0, o.excessBps ?? 0) * 25;
    this.hvOpps.sort((a, b) => Number(b.ok) - Number(a.ok) || eff(a) - eff(b));
  }

  /** Short venue's mid premium over the long venue, minus that pair's normal premium (bps). undefined until ~30 samples. */
  private hvExcess(symbol: string, longVenue: string, shortVenue: string): number | undefined {
    const l = this.bookOf(longVenue, symbol), s = this.bookOf(shortVenue, symbol);
    if (!l?.bids[0] || !l.asks[0] || !s?.bids[0] || !s.asks[0]) return undefined;
    const ml = (l.bids[0][0] + l.asks[0][0]) / 2, msd = (s.bids[0][0] + s.asks[0][0]) / 2;
    const normal = this.basis.normal(symbol, longVenue, shortVenue);
    return normal === undefined ? undefined : ((msd - ml) / ml) * 1e4 - normal;
  }

  /** Both legs of a hedged-volume pair at market, reduce-only, and forget the pair. */
  private async hvCloseAtMarket(p: HvPair, why: string) {
    const lz = Math.abs(this.ledger.position(p.longAcct, p.symbol).sizeBase);
    const sz = Math.abs(this.ledger.position(p.shortAcct, p.symbol).sizeBase);
    if (lz) await this.market(p.longAcct, p.longVenue, p.symbol, "sell", lz, "hedged_volume", why, true);
    if (sz) await this.market(p.shortAcct, p.shortVenue, p.symbol, "buy", sz, "hedged_volume", why, true);
    const same = (x: HvPair) => x.symbol === p.symbol && x.longAcct === p.longAcct && x.shortAcct === p.shortAcct;
    this.hvPairs = this.hvPairs.filter((x) => !same(x));
    this.hvPending = this.hvPending.filter((x) => !same(x));
  }

  /**
   * Hedged volume (the Atoma model): each wallet pairs two of its own accounts on different venues, long the cheapest
   * coin on one and short it on the other at equal size, holds for the account's holdMin, closes, and goes again.
   * maker-taker: one leg rests post-only at the touch (open and close), the other hedges at market when it fills.
   */
  private async runHedgedVolume(active: AccountStatus[], prevBooks: OrderBook[]) {
    const hv = active.filter((a) => a.strategy === "hedged_volume");
    await this.workHvPending(prevBooks);

    // Close pairs whose hold is up, or (basis entries) whose venue gap is back to normal.
    for (const p of [...this.hvPairs]) {
      const age = Date.now() - p.openedAt;
      const ex = p.entry === "basis" ? this.hvExcess(p.symbol, p.longVenue, p.shortVenue) : undefined;
      const converged = p.entry === "basis" && age > Math.max(60_000, minHoldMs(p.longVenue, p.shortVenue)) && ex !== undefined && ex <= 0;
      if (age < p.holdMin * 60_000 && !converged) continue;
      if (this.hvPending.some((x) => x.phase === "close" && x.symbol === p.symbol && x.longAcct === p.longAcct && x.shortAcct === p.shortAcct)) continue;
      if (p.style === "maker-taker" && p.makerLeg) {
        const [acct, mv, side] = p.makerLeg === "long" ? [p.longAcct, p.longVenue, "sell" as Side] : [p.shortAcct, p.shortVenue, "buy" as Side];
        const size = Math.abs(this.ledger.position(acct, p.symbol).sizeBase);
        const book = await this.getBook(mv, p.symbol);
        if (size > 0 && book?.bids[0] && book.asks[0]) {
          const touch = side === "sell" ? book.asks[0][0] : book.bids[0][0];
          const why = converged ? `close: gap back to normal (entered at +${(p.entryExcessBps ?? 0).toFixed(1)} bps)` : `close: hold ${p.holdMin}m done`;
          this.hvPending.push({ ...p, phase: "close", rest: postSide(book, side, touch, size), placedAt: Date.now(), why });
          continue;
        }
      }
      await this.hvCloseAtMarket(p, converged ? `close: gap back to normal (entered at +${(p.entryExcessBps ?? 0).toFixed(1)} bps)` : `close: hold ${p.holdMin}m done`);
    }

    // Open: cheapest pairs first, two idle accounts of the same wallet on the two venues, within the account's cost cap.
    const busy = new Set([...this.hvPairs, ...this.hvPending].flatMap((p) => [p.longAcct, p.shortAcct]));
    for (const o of this.hvOpps) {
      if (!o.ok) break; // sorted: tradeable first
      const longs = hv.filter((a) => a.venue === o.longVenue && !busy.has(a.id));
      // timer: funding-favoured direction only, under the cost cap. basis: the gap must be stretched our way by minEdgeBps,
      // and the cost net of that edge must be under the cap (the edge comes back when the gap reverts).
      const fits = (a: AccountStatus) => {
        const v = a.variant;
        if ((v.hvStyle ?? (v.hvEntry === "basis" ? "taker" : "maker-taker")) !== o.style) return false;
        if (v.hvEntry === "basis") return o.excessBps !== undefined && o.excessBps >= (v.minEdgeBps ?? 2) && hvCostAt(o, 0) - o.excessBps * 25 <= (v.maxCostPer1m ?? 60);
        return o.fundingBps >= 0 && hvCostAt(o, v.holdMin ?? 60) <= (v.maxCostPer1m ?? 30);
      };
      const pick = longs.map((l) => ({ l, s: hv.find((s) => s.venue === o.shortVenue && s.wallet === l.wallet && s.variant.hvGroup === l.variant.hvGroup && !busy.has(s.id)) })).find(({ l, s }) => s && fits(l));
      if (!pick?.s) continue;
      const { l, s } = pick as { l: AccountStatus; s: AccountStatus };
      const lm = this.markOf(o.longVenue, o.symbol), sm = this.markOf(o.shortVenue, o.symbol);
      if (!lm || !sm) continue;
      const legUsd = Math.min(l.variant.sizeUsd * l.variant.leverage, s.variant.sizeUsd * s.variant.leverage, CONFIG.risk.maxNotionalPerAccountUsd * 0.98);
      const size = legUsd / lm.markPx;
      if (!(size > 0)) continue;
      const blocked = this.preflight([{ accountId: l.id, venue: o.longVenue, symbol: o.symbol, side: "buy", sizeBase: size, px: lm.markPx }, { accountId: s.id, venue: o.shortVenue, symbol: o.symbol, side: "sell", sizeBase: size, px: sm.markPx }]);
      if (blocked) {
        const k = `${l.id}:${o.symbol}`;
        if (Date.now() - (this.hvSkipLog.get(k) ?? 0) > 30 * 60_000) { this.hvSkipLog.set(k, Date.now()); this.log(`hedged volume ${o.symbol} ${l.id}/${s.id} skipped: ${blocked}`); }
        continue;
      }
      const basis = l.variant.hvEntry === "basis";
      const holdMin = l.variant.holdMin ?? (basis ? 240 : 60);
      const est = basis ? hvCostAt(o, 0) - (o.excessBps ?? 0) * 25 : hvCostAt(o, holdMin);
      const base: HvPair = { symbol: o.symbol, longAcct: l.id, shortAcct: s.id, longVenue: o.longVenue, shortVenue: o.shortVenue, openedAt: Date.now(), holdMin, style: o.style, makerLeg: o.makerLeg, estCostPer1m: est, entry: basis ? "basis" : "timer", entryExcessBps: o.excessBps };
      if (o.style === "maker-taker" && o.makerLeg) {
        const mv = o.makerLeg === "long" ? o.longVenue : o.shortVenue;
        const book = await this.getBook(mv, o.symbol);
        if (!book?.bids[0] || !book.asks[0]) continue;
        const side: Side = o.makerLeg === "long" ? "buy" : "sell";
        const rest = postSide(book, side, side === "buy" ? book.bids[0][0] : book.asks[0][0], size);
        this.hvPending.push({ ...base, phase: "open", rest, placedAt: Date.now() });
        this.log(`hedged volume ${o.symbol} ${o.longVenue}/${o.shortVenue}: resting ${o.makerLeg} leg on ${mv} @ ${rest.px.toPrecision(6)} (est $${est.toFixed(0)}/1M)`);
      } else {
        const why = `open: est $${est.toFixed(0)}/1M, hold ${holdMin}m`;
        const ok1 = await this.market(l.id, o.longVenue, o.symbol, "buy", size, "hedged_volume", why);
        const ok2 = ok1 && (await this.market(s.id, o.shortVenue, o.symbol, "sell", size, "hedged_volume", why));
        if (ok1 && !ok2) await this.market(l.id, o.longVenue, o.symbol, "sell", size, "hedged_volume", "unwind: hedge leg failed", true);
        if (!(ok1 && ok2)) continue;
        this.hvPairs.push(base);
      }
      busy.add(l.id).add(s.id);
    }
  }

  /** Resting hedged-volume legs: re-peg to the touch, time out, and on a fill hedge (open) or close (close) the other leg. */
  private async workHvPending(prevBooks: OrderBook[]) {
    for (const p of [...this.hvPending]) {
      const drop = () => { this.hvPending = this.hvPending.filter((x) => x !== p); };
      const mv = p.makerLeg === "short" ? p.shortVenue : p.longVenue;
      const macct = p.makerLeg === "short" ? p.shortAcct : p.longAcct;
      const closing = p.phase === "close";
      if (Date.now() - p.placedAt > CONFIG.hedgedVolume.pendingTimeoutMin * 60_000) {
        drop();
        if (closing) await this.hvCloseAtMarket(p, "close: maker leg did not fill, crossing");
        else this.log(`hedged volume ${p.symbol}: resting entry on ${mv} timed out, cancelled`);
        continue;
      }
      const prev = prevBooks.find((b) => b.venue === mv && b.symbol === p.symbol), next = await this.getBook(mv, p.symbol);
      if (!prev || !next?.bids[0] || !next.asks[0]) continue;
      const st = stepSide(p.rest, prev, next);
      if (!st.filled) {
        const touch = p.rest.side === "sell" ? next.asks[0][0] : next.bids[0][0];
        p.rest = touch === st.r.px ? st.r : postSide(next, st.r.side, touch, st.r.size);
        continue;
      }
      drop();
      const why = closing ? `${p.why ?? `close: hold ${p.holdMin}m done`} (maker leg)` : `open: est $${p.estCostPer1m.toFixed(0)}/1M, hold ${p.holdMin}m (maker leg)`;
      const conflict = this.selfTradeConflict(macct, mv, p.symbol, p.rest.side, closing);
      const r = conflict ? { ok: false, reason: conflict } : paperMakerFill({ idempotencyKey: randomUUID(), accountId: macct, venue: mv, symbol: p.symbol, side: p.rest.side, sizeBase: p.rest.size, type: "limit", limitPx: p.rest.px, reduceOnly: closing, strategy: "hedged_volume", reason: why }, p.rest.px, this.riskCtx());
      if (!r.ok) {
        this.log(`✗ ${macct} hedged volume maker fill blocked: ${r.reason}`);
        if (closing) await this.hvCloseAtMarket(p, "close: maker leg blocked, crossing");
        continue;
      }
      this.log(`✓ ${macct} ${p.rest.side} ${p.symbol} @ ${p.rest.px.toPrecision(6)} (${why})`);
      const [hacct, hv] = p.makerLeg === "short" ? [p.longAcct, p.longVenue] : [p.shortAcct, p.shortVenue];
      if (closing) {
        const hz = this.ledger.position(hacct, p.symbol).sizeBase;
        if (hz) await this.market(hacct, hv, p.symbol, hz > 0 ? "sell" : "buy", Math.abs(hz), "hedged_volume", "close: hedge leg", true);
        this.hvPairs = this.hvPairs.filter((x) => !(x.symbol === p.symbol && x.longAcct === p.longAcct && x.shortAcct === p.shortAcct));
        continue;
      }
      const hside: Side = p.makerLeg === "short" ? "buy" : "sell";
      const ok = await this.market(hacct, hv, p.symbol, hside, p.rest.size, "hedged_volume", `${why.replace(" (maker leg)", "")} (hedge)`);
      if (!ok) { await this.market(macct, mv, p.symbol, p.rest.side === "buy" ? "sell" : "buy", p.rest.size, "hedged_volume", "unwind: hedge leg failed", true); continue; }
      const { phase: _phase, rest: _rest, placedAt: _placed, why: _why, ...pair } = p;
      this.hvPairs.push({ ...pair, openedAt: Date.now() });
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
      const holdMin = this.accounts.find((x) => x.id === p.buyAcct)?.variant.maxHoldMin ?? CONFIG.spreadArb.maxHoldMinutes;
      const age = Date.now() - p.openedAt;
      const timedOut = age > Math.max(holdMin * 60_000, minHoldMs(p.buyVenue, p.sellVenue));
      // Converged closes wait out the venue's minimum hold (Imperial: 10 min, or the volume earns no points).
      if ((excessBps <= CONFIG.spreadArb.closeAtBps && age >= minHoldMs(p.buyVenue, p.sellVenue)) || timedOut) {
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
      const takes = (a: AccountStatus) => o.netBps >= (a.variant.minNetBps ?? -Infinity);
      const buyer = sa.find((a) => a.venue === o.buyVenue && !busy.has(a.id) && takes(a));
      const seller = sa.find((a) => a.venue === o.sellVenue && !busy.has(a.id) && takes(a));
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
    const mms = active.filter((x) => x.strategy === "market_making");
    if (!mms.length) return;
    const prevOf = (venue: string, symbol: string) => prevBooks.find((b) => b.venue === venue && b.symbol === symbol);
    const byId = new Map(this.accounts.map((x) => [x.id, x.venue]));
    const fsvoCoins = new Set([...this.fsvoAssignment()].map(([id, s]) => `${byId.get(id)}:${s}`));
    for (const b of this.books) {
      if (!fsvoSymbols().includes(b.symbol)) continue;
      const k = `${b.venue}:${b.symbol}`;
      (this.mmState.get(k) ?? this.mmState.set(k, new MMState()).get(k)!).update(b);
    }
    for (const a of mms) {
      const cur = this.quotes.get(a.id);
      // 1. Did last tick's resting quotes fill? Queue model: our place in line vs the size that left the book.
      if (cur) {
        const prev = prevOf(a.venue, cur.symbol), next = this.bookOf(a.venue, cur.symbol);
        if (prev && next) {
          for (const k of ["bid", "ask"] as const) {
            const r = cur[k];
            if (!r) continue;
            const st = stepSide(r, prev, next);
            cur[k] = st.r;
            if (!st.filled) continue;
            cur[k] = undefined;
            const res = paperMakerFill({ idempotencyKey: randomUUID(), accountId: a.id, venue: a.venue, symbol: cur.symbol, side: r.side, sizeBase: r.size, type: "limit", limitPx: r.px, strategy: "market_making", reason: "mm quote filled" }, r.px, this.riskCtx());
            this.log(res.ok ? `✓ ${a.id} MM ${r.side} ${cur.symbol} @ ${r.px.toPrecision(6)}` : `✗ ${a.id} MM fill blocked: ${res.reason}`);
            const ms = this.mmState.get(`${a.venue}:${cur.symbol}`);
            if (ms && res.ok) ms.lastFill = { side: r.side, tick: this.tickCount };
          }
        }
      }
      // 2. Keep working the symbol we hold inventory in; otherwise quote the first FSVZO symbol on this venue that no
      // other account of Jay's is quoting or holding there (two of our accounts quoting one book could fill each other).
      const taken = (s: string) => fsvoCoins.has(`${a.venue}:${s}`) || this.accounts.some((o) => o.id !== a.id && o.venue === a.venue && (this.quotes.get(o.id)?.symbol === s || this.ledger.position(o.id, s).sizeBase !== 0));
      const held = cur && this.ledger.position(a.id, cur.symbol).sizeBase !== 0 ? cur.symbol : undefined;
      const symbol = held ?? fsvoSymbols().find((s) => this.bookOf(a.venue, s) && !taken(s));
      const book = symbol ? this.bookOf(a.venue, symbol) : undefined;
      if (!symbol || !book) { this.quotes.delete(a.id); continue; }
      const mid = (book.bids[0][0] + book.asks[0][0]) / 2;
      const v = a.variant;
      const p = defaultMMParams((v.sizeUsd / 4) / mid, (v.sizeUsd * v.leverage) / mid);
      if (v.halfSpreadBps) p.halfSpreadBps = v.halfSpreadBps;
      if (v.skewBps !== undefined) p.inventorySkewBps = v.skewBps;
      if (v.biasBps !== undefined) p.fsvoBiasBps = v.biasBps;
      if (v.mmModel === "as") {
        Object.assign(p, { model: "as", makerFeeBps: (VENUES[a.venue]?.makerFee ?? 0.0002) * 1e4, gamma: v.gamma ?? 1, volMult: v.volMult ?? 1.5, toxicity: v.toxicity ?? true });
        if (!v.halfSpreadBps) p.halfSpreadBps = 2;
      }
      const q = computeQuotes(book, this.ledger.position(a.id, symbol).sizeBase, p, this.signals.confluence(symbol).score, this.mmState.get(`${a.venue}:${symbol}`), this.tickCount);
      if (!q) { this.quotes.delete(a.id); continue; }
      // 3. Requote only when the target moved enough; otherwise keep the resting order and its place in the queue.
      const same = cur?.symbol === symbol ? cur : undefined;
      const halfBps = ((q.askPx - q.bidPx) / 2 / q.fairPx) * 1e4;
      const tol = Math.max(0.5, 0.2 * halfBps);
      const keep = (r: RestingSide | undefined, px: number, size: number): r is RestingSide =>
        !!r && size > 0 && (Math.abs(r.px - px) / px) * 1e4 < tol && Math.abs(r.size - size) <= 0.25 * size;
      const bid = q.bidSize > 0 ? (keep(same?.bid, q.bidPx, q.bidSize) ? same!.bid : postSide(book, "buy", q.bidPx, q.bidSize)) : undefined;
      const ask = q.askSize > 0 ? (keep(same?.ask, q.askPx, q.askSize) ? same!.ask : postSide(book, "sell", q.askPx, q.askSize)) : undefined;
      this.quotes.set(a.id, {
        symbol, bid, ask,
        q: { ...q, bidPx: bid?.px ?? q.bidPx, askPx: ask?.px ?? q.askPx, bidSize: bid?.size ?? 0, askSize: ask?.size ?? 0 },
      });
    }
  }

  private async runFsvo(active: AccountStatus[]) {
    const assigned = this.fsvoAssignment();
    // Fetch candles for every account-specific setup (entry + trend timeframe) whose bar just closed.
    const specPairs = active.filter((x) => x.strategy === "fsvo" && x.variant.colour && assigned.get(x.id))
      .flatMap((x) => [x.variant.timeframe, x.variant.htf].filter((t): t is string => !!t).map((tf) => ({ symbol: assigned.get(x.id)!, tf })));
    if (specPairs.length) await this.specSignals.refresh(specPairs);
    for (const a of active.filter((x) => x.strategy === "fsvo")) {
      // Close anything left on coins this account no longer owns (e.g. after the assignment changed).
      for (const [sym, pos] of Object.entries(this.ledger.book(a.id).positions)) {
        if (pos.sizeBase && sym !== assigned.get(a.id) && this.markOf(a.venue, sym))
          await this.market(a.id, a.venue, sym, pos.sizeBase > 0 ? "sell" : "buy", Math.abs(pos.sizeBase), "fsvo", "close: coin reassigned", true);
      }
      for (const symbol of [assigned.get(a.id)].filter((x): x is string => !!x)) {
        const m = this.markOf(a.venue, symbol);
        if (!m) continue;
        const tf = a.variant.timeframe ?? "confluence";
        let dir = 0;
        const spec = fsvoSpecOf(a);
        if (spec) {
          // Own indicator settings: entry tf + trend gate + confirm + long-only, same rules as the backtest.
          // No candles yet: keep whatever we hold.
          const curDir = Math.sign(this.ledger.position(a.id, symbol).sizeBase);
          dir = this.specSignals.direction(symbol, spec, curDir) ?? curDir;
        } else if (tf === "confluence") {
          const c = this.signals.confluence(symbol);
          dir = c.coverage >= 0.5 ? (c.score > 0.5 ? 1 : c.score < -0.5 ? -1 : 0) : 0;
        } else {
          const s = this.signals.get(symbol, tf as Timeframe);
          dir = s ? (s.signal === "long" ? 1 : s.signal === "short" ? -1 : 0) : 0;
        }
        // Higher-timeframe filter: only hold while the bigger trend agrees, flat otherwise.
        if (dir !== 0 && a.variant.htf && !spec) {
          const h = this.signals.get(symbol, a.variant.htf as Timeframe);
          const hd = h ? (h.signal === "long" ? 1 : h.signal === "short" ? -1 : 0) : 0;
          if (hd !== dir) dir = 0;
        }
        const cur = this.ledger.position(a.id, symbol).sizeBase;
        // Trailing stop: once price gives back stopPct from its best since entry, go flat and stay flat until the
        // signal changes direction (re-entering the same losing signal is what bled the short timeframes).
        const tk = `${a.id}:${symbol}`;
        const tr = this.fsvoTrail.get(tk) ?? this.fsvoTrail.set(tk, {}).get(tk)!;
        if (tr.stoppedDir !== undefined && dir !== tr.stoppedDir) tr.stoppedDir = undefined;
        if (!cur) tr.best = undefined;
        else if (a.variant.stopPct) {
          tr.best = tr.best === undefined ? m.markPx : cur > 0 ? Math.max(tr.best, m.markPx) : Math.min(tr.best, m.markPx);
          const giveBack = cur > 0 ? (tr.best - m.markPx) / tr.best : (m.markPx - tr.best) / tr.best;
          if (giveBack * 100 >= a.variant.stopPct && Math.sign(cur) === dir) { tr.stoppedDir = dir; this.log(`${a.id} ${symbol} FSVO trailing stop (${(giveBack * 100).toFixed(2)}% off best)`); }
        }
        if (tr.stoppedDir !== undefined && dir === tr.stoppedDir) dir = 0;
        const target = (dir * a.variant.sizeUsd * a.variant.leverage) / m.markPx;
        const delta = target - cur;
        const reducing = Math.abs(target) < Math.abs(cur) && (target === 0 || Math.sign(target) === Math.sign(cur));
        const why = `FSVO ${tf} -> ${dir > 0 ? "long" : dir < 0 ? "short" : tr.stoppedDir !== undefined ? "flat (stopped)" : "flat"}`;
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
    const pts = this.pointsThisWeek();
    const accounts = this.accounts.map((a) => {
      const b = this.ledger.book(a.id);
      const mode = effectiveMode(a.mode ?? "paper", a.venue);
      const vm = this.marksFor(a.venue);
      const unrealized = this.ledger.unrealized(a.id, vm);
      const net = b.realizedPnlUsd + unrealized + b.fundingUsd - b.feesUsd;
      const points = pts.get(a.id);
      return {
        id: a.id, wallet: a.wallet, venue: a.venue, strategy: a.strategy, suite: suiteOf(a), setup: variantLabel(a), variant: a.variant, active: a.active, blockedReason: a.blockedReason,
        mode: mode.requested, effectiveMode: a.active ? mode.effective : "off", modeReason: mode.reason,
        capitalUsd: a.capitalUsd, equityUsd: a.capitalUsd + net, dayPnlUsd: b.dayPnlUsd,
        pointsWeek: points ?? null,
        // Simple version until milestone 3's full breakdown: net trading cost / points. Negative = paid to farm.
        costPerPoint: points ? -net / points : null,
        quoting: this.quotes.get(a.id)?.symbol ?? null,
        realizedPnlUsd: b.realizedPnlUsd, unrealizedPnlUsd: unrealized, fundingUsd: b.fundingUsd, feesUsd: b.feesUsd,
        volumeUsd: b.volumeUsd, makerVolumeUsd: b.makerVolumeUsd, notionalUsd: this.ledger.notional(a.id, vm),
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
      hedgedOpps: this.hvOpps.filter((o) => o.ok).slice(0, 30),
      hedgedPairs: this.hvPairs,
      hedgedPending: this.hvPending.map((p) => ({ symbol: p.symbol, longAcct: p.longAcct, shortAcct: p.shortAcct, longVenue: p.longVenue, shortVenue: p.shortVenue, phase: p.phase, makerLeg: p.makerLeg, px: p.rest.px, placedAt: p.placedAt, estCostPer1m: p.estCostPer1m })),
      fsvo: this.signals.matrix(),
      accounts,
      events: this.events.slice(0, 80),
      errors: this.errors,
    };
  }
}
