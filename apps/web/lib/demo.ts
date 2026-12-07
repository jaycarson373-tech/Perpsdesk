import "server-only";
import { fitAll, toCsv, weekStart } from "./pointsModel";
import {
  TIMEFRAMES,
  type AccountRow,
  type DeskState,
  type FsvoRow,
  type FsvoSignal,
  type FundingArbOpportunity,
  type FundingPair,
  type PointsEntry,
  type SpreadArbOpportunity,
  type SpreadPair,
  type StrategyFamily,
  type Timeframe,
} from "./types";

/**
 * Generated desk snapshot with the same shape as the worker's GET /api/state, /api/points and /api/points/model.
 * Deterministic per 5-second slot, so every endpoint agrees and the numbers move like a running desk.
 */

const SLOT_MS = 5000;
const HOURS_PER_YEAR = 24 * 365;
const VENUES = ["hyperliquid", "pacifica", "lighter", "extended", "paradex", "backpack", "variational", "real", "imperial"];
const ADAPTERS = ["hyperliquid", "pacifica", "lighter", "extended", "paradex", "backpack"];
const CAPS: Record<string, number> = { hyperliquid: 4, pacifica: 10, lighter: 12, extended: 3, paradex: 3, backpack: 2 };
// Same fees as the worker config (Pacifica, Lighter, Paradex verified live 2026-12-07).
const TAKER: Record<string, number> = { hyperliquid: 0.00045, pacifica: 0.0004, lighter: 0, extended: 0.00025, paradex: 0.0002, backpack: 0.0005 };
const MAKER: Record<string, number> = { hyperliquid: 0.00015, pacifica: 0.00015, lighter: 0, extended: 0, paradex: 0, backpack: 0.0002 };
const FARM = ["pacifica", "lighter"];
const SYMBOLS: Record<string, number> = { BTC: 95000, ETH: 3400, SOL: 190, HYPE: 32, WIF: 1.8, XPL: 1.1 };
const INTERVAL: Record<string, Record<string, number>> = {
  hyperliquid: { BTC: 1, ETH: 1, SOL: 1, HYPE: 1, WIF: 1, XPL: 1 },
  pacifica: { BTC: 1, ETH: 1, SOL: 1, HYPE: 1, WIF: 4, XPL: 1 },
  lighter: { BTC: 1, ETH: 1, SOL: 1, HYPE: 1, WIF: 1, XPL: 1 },
  extended: { BTC: 1, ETH: 1, SOL: 1, HYPE: 1, WIF: 1, XPL: 1 },
  paradex: { BTC: 8, ETH: 8, SOL: 8, HYPE: 8, WIF: 8, XPL: 8 },
  backpack: { BTC: 1, ETH: 1, SOL: 1, HYPE: 1, WIF: 1, XPL: 1 },
};
const FSVO_SYMBOLS = ["BTC", "ETH", "SOL", "HYPE"];
const TF_MIN: Record<Timeframe, number> = { "1m": 1, "3m": 3, "5m": 5, "15m": 15, "30m": 30, "45m": 45, "1h": 60, "2h": 120, "3h": 180, "4h": 240 };
const FSVO_VARIANTS = [...TIMEFRAMES, "confluence"];

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
function hash(str: string) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
const r01 = (key: string) => rng(hash(key))();

/* ---------- mutable demo state (per server instance; resets on cold start) ---------- */
const g = globalThis as unknown as { __deskDemo?: { kill: boolean; points: PointsEntry[]; events: { ts: number; msg: string }[] } };
const mem = (g.__deskDemo ??= { kill: false, points: [], events: [] });

export function demoSetKill(on: boolean | undefined) {
  mem.kill = on ?? !mem.kill;
  mem.events.unshift({ ts: Date.now(), msg: `kill switch ${mem.kill ? "ON" : "off"}` });
  return { killSwitch: mem.kill };
}

export function demoAddPoints(rows: PointsEntry[]) {
  mem.points.push(...rows);
  return { added: rows.length };
}

/* ---------- markets ---------- */

function prices(now: number) {
  const t = now / 3_600_000;
  const out = new Map<string, number>();
  for (const [s, p] of Object.entries(SYMBOLS)) {
    const drift = Math.sin(t * 0.7 + hash(s) % 7) * 0.012 + Math.sin(now / 47_000 + (hash(s) % 13)) * 0.0015;
    out.set(s, p * (1 + drift));
  }
  return out;
}

function fundingHourly(venue: string, symbol: string, now: number) {
  const base = (r01(`f:${venue}:${symbol}`) - 0.42) * 0.0001;
  const wave = Math.sin(now / 5_400_000 + (hash(venue + symbol) % 11)) * 0.00003;
  const jitter = (r01(`fj:${venue}:${symbol}:${Math.floor(now / SLOT_MS)}`) - 0.5) * 0.000004;
  return base + wave + jitter;
}

function bookCost(venue: string, symbol: string, now: number) {
  const thin = symbol === "XPL" && venue === "lighter";
  const slot = Math.floor(now / SLOT_MS);
  const halfSpreadBps = 0.4 + r01(`hs:${venue}:${symbol}:${slot}`) * (symbol === "BTC" || symbol === "ETH" ? 0.8 : 2.5);
  const slipBps = thin ? 6 : 0.1 + r01(`sl:${venue}:${symbol}`) * 0.6;
  return { halfSpreadFrac: halfSpreadBps / 1e4, buySlipFrac: slipBps / 1e4, sellSlipFrac: slipBps / 1e4, fillable: !thin };
}

function scanFunding(now: number): FundingArbOpportunity[] {
  const out: FundingArbOpportunity[] = [];
  const holdHours = 72;
  for (const symbol of Object.keys(SYMBOLS)) {
    for (const hi of ADAPTERS) {
      for (const lo of ADAPTERS) {
        const fh = fundingHourly(hi, symbol, now), fl = fundingHourly(lo, symbol, now);
        if (hi === lo || fh <= fl) continue;
        const spreadHourly = fh - fl;
        const spike = symbol === "WIF" || r01(`spike:${hi}:${lo}:${symbol}`) < 0.2;
        const r24 = spreadHourly * (spike ? 0.3 + r01(`r24:${hi}${lo}${symbol}`) * 0.15 : 0.75 + r01(`r24:${hi}${lo}${symbol}`) * 0.35);
        const r7 = r01(`h7:${hi}${lo}${symbol}`) < 0.2 ? undefined : spreadHourly * (0.55 + r01(`r7:${hi}${lo}${symbol}`) * 0.5);
        const rankHourly = Math.min(spreadHourly, r24);
        const feeCostFrac = 2 * ((TAKER[hi] ?? 0.0005) + (TAKER[lo] ?? 0.0005));
        const ch = bookCost(hi, symbol, now), cl = bookCost(lo, symbol, now);
        const execCostFrac = 2 * ch.halfSpreadFrac + ch.sellSlipFrac + ch.buySlipFrac + 2 * cl.halfSpreadFrac + cl.buySlipFrac + cl.sellSlipFrac;
        const totalCost = feeCostFrac + execCostFrac;
        const ih = INTERVAL[hi][symbol], il = INTERVAL[lo][symbol];
        const flags: string[] = [];
        if (r24 < spreadHourly * 0.5) flags.push("snapshot spike (24h realized much lower)");
        if (!ch.fillable || !cl.fillable) flags.push("thin book at size");
        if (ih !== il) flags.push(`mixed intervals ${ih}h/${il}h`);
        const basisBps = ((r01(`b:${hi}:${symbol}`) - r01(`b:${lo}:${symbol}`)) * 8);
        const netApr = (rankHourly * holdHours - totalCost) * (HOURS_PER_YEAR / holdHours);
        const pointsEligible = FARM.includes(hi) || FARM.includes(lo);
        const fillable = !flags.includes("thin book at size");
        const mode = !fillable || basisBps <= -15 ? null : netApr >= 0.15 ? "profit" : pointsEligible && netApr >= -0.1 ? "points" : null;
        const nextOf = (h: number) => Math.ceil(now / (h * 3_600_000)) * h * 3_600_000;
        out.push({
          symbol, shortVenue: hi, longVenue: lo,
          shortFundingHourly: fh, longFundingHourly: fl, shortIntervalHours: ih, longIntervalHours: il,
          nextFundingTs: Math.min(nextOf(ih), nextOf(il)),
          spreadHourly, realized24hHourly: r24, realized7dHourly: r7, rankHourly,
          grossApr: rankHourly * HOURS_PER_YEAR, feeCostFrac, execCostFrac, netApr,
          breakevenHours: rankHourly > 0 ? totalCost / rankHourly : null,
          basisBps, minOiUsd: 2e6 + r01(`oi:${hi}${lo}${symbol}`) * 4e7, fillable, pointsEligible, mode, flags,
        });
      }
    }
  }
  return out.sort((a, b) => b.netApr - a.netApr);
}

function scanSpread(now: number): SpreadArbOpportunity[] {
  const pxs = prices(now);
  const slot = Math.floor(now / SLOT_MS);
  const out: SpreadArbOpportunity[] = [];
  for (const symbol of ["BTC", "ETH", "SOL", "HYPE"]) {
    const mid = pxs.get(symbol)!;
    const quotes = ADAPTERS.map((v) => {
      const skew = (r01(`sk:${v}:${symbol}:${slot}`) - 0.5) * 9e-4;
      const half = mid * (0.6 + r01(`hf:${v}:${symbol}:${slot}`) * 1.4) * 1e-4;
      const m = mid * (1 + skew);
      return { v, bid: m - half, ask: m + half, bidSz: (2 + r01(`bz:${v}${symbol}${slot}`) * 20) * 1000 / mid, askSz: (2 + r01(`az:${v}${symbol}${slot}`) * 20) * 1000 / mid };
    });
    for (const buy of quotes) for (const sell of quotes) {
      if (buy.v === sell.v) continue;
      const grossBps = ((sell.bid - buy.ask) / buy.ask) * 1e4;
      const feeBps = ((TAKER[buy.v] ?? 0.0005) + (TAKER[sell.v] ?? 0.0005)) * 1e4;
      const netBps = grossBps - feeBps;
      const pointsEligible = FARM.includes(buy.v) || FARM.includes(sell.v);
      const mode = netBps >= 3 ? "profit" : pointsEligible && netBps >= -3 ? "points" : null;
      if (grossBps <= 0 && mode === null) continue;
      out.push({ symbol, buyVenue: buy.v, sellVenue: sell.v, buyPx: buy.ask, sellPx: sell.bid, grossBps, feeBps, netBps, maxSizeBase: Math.min(buy.askSz, sell.bidSz), pointsEligible, mode });
    }
  }
  return out.sort((a, b) => b.netBps - a.netBps);
}

/* ---------- accounts ---------- */

interface DemoAccount {
  id: string; wallet: string; venue: string; strategy: StrategyFamily;
  variant: AccountRow["variant"]; active: boolean; blockedReason?: string;
}

function accountsGrid(): DemoAccount[] {
  const out: DemoAccount[] = [];
  const used = new Map<string, number>();
  let i = 0;
  for (let w = 1; w <= 17 && out.length < 100; w++) {
    const wallet = `w${String(w).padStart(2, "0")}`;
    for (const venue of VENUES) {
      if (out.length >= 100) break;
      const slot = i % 10;
      const strategy: StrategyFamily = slot < 4 ? "fsvo" : slot < 7 ? "funding_arb" : slot < 8 ? "spread_arb" : "market_making";
      const variant: AccountRow["variant"] =
        strategy === "fsvo"
          ? { timeframe: FSVO_VARIANTS[Math.floor((i / 10) * 4 + slot) % FSVO_VARIANTS.length], orderStyle: w % 2 ? "market" : "limit", leverage: 2 + (w % 3), sizeUsd: 50 }
          : { orderStyle: strategy === "market_making" ? "limit" : "market", leverage: 2 + (i % 4), sizeUsd: 40 + (i % 5) * 10 };
      const id = `${wallet}-${venue}`;
      let active = true, blockedReason: string | undefined;
      if (w === 9 && venue === "pacifica") { active = false; blockedReason = "disabled"; }
      else if (!ADAPTERS.includes(venue)) { active = false; blockedReason = "no adapter yet (manual)"; }
      else {
        const n = (used.get(venue) ?? 0) + 1;
        if (n > CAPS[venue]) { active = false; blockedReason = `over confirmed cap (${CAPS[venue]}) — confirm venue rules, then raise MAX_ACCTS_${venue.toUpperCase()}`; }
        else used.set(venue, n);
      }
      out.push({ id, wallet, venue, strategy, variant, active, blockedReason });
      i++;
    }
  }
  return out;
}

const EDGE_BPS: Record<StrategyFamily, [number, number]> = { funding_arb: [-1.2, 0.4], spread_arb: [-0.4, 2.8], market_making: [0.2, 2.8], fsvo: [-6, 10] };

function pairsFor(accts: DemoAccount[], opps: FundingArbOpportunity[], now: number) {
  const fa = accts.filter((a) => a.active && a.strategy === "funding_arb");
  const sa = accts.filter((a) => a.active && a.strategy === "spread_arb");
  const fundingPairs: FundingPair[] = [];
  const busy = new Set<string>();
  for (const o of opps.filter((x) => x.mode)) {
    if (fundingPairs.length >= 4 || fundingPairs.some((p) => p.symbol === o.symbol)) continue;
    const s = fa.find((a) => a.venue === o.shortVenue && !busy.has(a.id));
    const l = fa.find((a) => a.venue === o.longVenue && !busy.has(a.id));
    if (!s || !l) continue;
    busy.add(s.id).add(l.id);
    const age = (1 + r01(`age:${o.symbol}`) * 30) * 3_600_000;
    fundingPairs.push({ symbol: o.symbol, shortAcct: s.id, longAcct: l.id, shortVenue: o.shortVenue, longVenue: o.longVenue, openedAt: Math.floor((now - age) / 60_000) * 60_000 });
  }
  const spreadPairs: SpreadPair[] = [];
  const b = sa.find((a) => a.venue === "lighter"), s2 = sa.find((a) => a.venue === "hyperliquid");
  if (b && s2 && Math.floor(now / 300_000) % 3 !== 0) {
    spreadPairs.push({ symbol: "SOL", buyAcct: b.id, sellAcct: s2.id, buyVenue: "lighter", sellVenue: "hyperliquid", openedAt: Math.floor(now / 300_000) * 300_000 });
  }
  return { fundingPairs, spreadPairs };
}

function buildAccounts(accts: DemoAccount[], fundingPairs: FundingPair[], spreadPairs: SpreadPair[], now: number): AccountRow[] {
  const pxs = prices(now);
  const weekMs = Date.parse(`${weekStart(new Date(now))}T00:00:00Z`);
  const hours = (now - weekMs) / 3_600_000 + 30;
  const slot = Math.floor(now / SLOT_MS);
  return accts.map((a) => {
    const zero = { realizedPnlUsd: 0, unrealizedPnlUsd: 0, fundingUsd: 0, feesUsd: 0, volumeUsd: 0, makerVolumeUsd: 0, notionalUsd: 0, positions: [] };
    if (!a.active) return { ...a, ...zero };
    const k = r01(`act:${a.id}`);
    const turnover = a.strategy === "market_making" ? 3.2 : a.strategy === "fsvo" ? 1.1 : a.strategy === "spread_arb" ? 0.9 : 0.25;
    const volumeUsd = a.variant.sizeUsd * a.variant.leverage * turnover * hours * (0.6 + k * 0.8);
    const makerShare = a.strategy === "market_making" ? 0.92 : a.variant.orderStyle === "limit" ? 0.35 : 0;
    const makerVolumeUsd = volumeUsd * makerShare;
    const feesUsd = makerVolumeUsd * (MAKER[a.venue] ?? 0) + (volumeUsd - makerVolumeUsd) * (TAKER[a.venue] ?? 0);
    const [lo, hi] = EDGE_BPS[a.strategy];
    const edge = lo + r01(`edge:${a.id}`) * (hi - lo);
    const realizedPnlUsd = (volumeUsd * edge) / 1e4;

    const positions: AccountRow["positions"] = [];
    const fp = fundingPairs.find((p) => p.shortAcct === a.id || p.longAcct === a.id);
    const sp = spreadPairs.find((p) => p.buyAcct === a.id || p.sellAcct === a.id);
    if (fp) {
      const p = pxs.get(fp.symbol)!;
      const size = (a.variant.sizeUsd * a.variant.leverage) / p;
      positions.push({ symbol: fp.symbol, sizeBase: fp.shortAcct === a.id ? -size : size, avgPx: p * (1 + (r01(`ap:${a.id}`) - 0.5) * 0.01) });
    } else if (sp) {
      const p = pxs.get(sp.symbol)!;
      const size = (a.variant.sizeUsd * a.variant.leverage * 0.5) / p;
      positions.push({ symbol: sp.symbol, sizeBase: sp.buyAcct === a.id ? size : -size, avgPx: p * (1 + (r01(`ap:${a.id}`) - 0.5) * 0.002) });
    } else if (a.strategy === "fsvo") {
      for (const s of ["BTC", "ETH", "SOL"]) {
        const dir = r01(`fd:${a.id}:${s}:${Math.floor(now / (TF_MIN["15m"] * 60_000))}`);
        if (dir < 0.3) continue;
        const p = pxs.get(s)!;
        const size = ((dir > 0.65 ? 1 : -1) * a.variant.sizeUsd * a.variant.leverage) / 3 / p;
        positions.push({ symbol: s, sizeBase: size, avgPx: p * (1 + (r01(`fa:${a.id}:${s}`) - 0.5) * 0.008) });
      }
    } else if (a.strategy === "market_making") {
      const p = pxs.get("BTC")!;
      const inv = (r01(`inv:${a.id}:${Math.floor(slot / 6)}`) - 0.5) * (a.variant.sizeUsd / 2) / p;
      if (Math.abs(inv * p) > 2) positions.push({ symbol: "BTC", sizeBase: inv, avgPx: p * (1 + (r01(`ia:${a.id}:${Math.floor(slot / 6)}`) - 0.5) * 0.001) });
    }
    let unrealizedPnlUsd = 0, notionalUsd = 0;
    for (const p of positions) { const m = pxs.get(p.symbol)!; unrealizedPnlUsd += p.sizeBase * (m - p.avgPx); notionalUsd += Math.abs(p.sizeBase) * m; }
    const fundingUsd = a.strategy === "funding_arb" ? a.variant.sizeUsd * a.variant.leverage * hours * (0.00005 + k * 0.00006) : positions.length ? (r01(`fu:${a.id}`) - 0.6) * 0.002 * hours : 0;
    return { ...a, realizedPnlUsd, unrealizedPnlUsd, fundingUsd, feesUsd, volumeUsd, makerVolumeUsd, notionalUsd, positions };
  });
}

/* ---------- FSVZO ---------- */

function fsvoMatrix(now: number): FsvoRow[] {
  return FSVO_SYMBOLS.map((symbol) => {
    const bias = r01(`bias:${symbol}:${Math.floor(now / 14_400_000)}`) - 0.5;
    let num = 0, den = 0, total = 0;
    const cells = {} as Record<Timeframe, FsvoSignal>;
    for (const tf of TIMEFRAMES) {
      const w = Math.sqrt(TF_MIN[tf]);
      total += w;
      const bar = Math.floor(now / (TF_MIN[tf] * 60_000));
      const stale = r01(`st:${symbol}:${tf}:${Math.floor(bar / 4)}`) < 0.12;
      const r = r01(`sig:${symbol}:${tf}:${bar}`) + bias * (TF_MIN[tf] >= 60 ? 0.8 : 0.4);
      const sig: FsvoSignal = stale ? null : r > 0.56 ? "long" : r < 0.44 ? "short" : "flat";
      cells[tf] = sig;
      if (!sig) continue;
      num += (sig === "long" ? 1 : sig === "short" ? -1 : 0) * w;
      den += w;
    }
    return { symbol, ...cells, score: den ? num / den : 0, coverage: total ? den / total : 0 };
  });
}

/* ---------- events ---------- */

function eventsFor(accts: DemoAccount[], now: number) {
  const pxs = prices(now);
  const active = accts.filter((a) => a.active);
  const out: { ts: number; msg: string }[] = [];
  const cur = Math.floor(now / SLOT_MS);
  for (let s = cur; s > cur - 160 && out.length < 80; s--) {
    const r = rng(s * 7919);
    const n = r() < 0.55 ? 1 : r() < 0.5 ? 2 : 0;
    for (let j = 0; j < n; j++) {
      const a = active[Math.floor(r() * active.length)];
      const sym = ["BTC", "ETH", "SOL"][Math.floor(r() * 3)];
      const p = pxs.get(sym)! * (1 + (r() - 0.5) * 0.001);
      const side = r() < 0.5 ? "buy" : "sell";
      const size = ((a.variant.sizeUsd * a.variant.leverage) / 3 / p).toPrecision(3);
      const ts = s * SLOT_MS + Math.floor(r() * SLOT_MS);
      const roll = r();
      let msg: string;
      if (a.strategy === "fsvo") {
        const tf = a.variant.timeframe ?? "confluence";
        msg = roll < 0.08 ? `✗ ${a.id} ${side} ${sym}: daily loss limit reached` : `✓ ${a.id} ${side} ${size} ${sym} @ ${p.toPrecision(6)} (FSVO ${tf} -> ${side === "buy" ? "long" : "short"})`;
      } else if (a.strategy === "market_making") {
        msg = `✓ ${a.id} MM ${side} ${sym} @ ${p.toPrecision(6)}`;
      } else if (a.strategy === "spread_arb") {
        msg = roll < 0.5 ? `✓ ${a.id} ${side} ${size} ${sym} @ ${p.toPrecision(6)} (open (points): ${(-r() * 2.5).toFixed(1)} bps net)` : `✓ ${a.id} ${side} ${size} ${sym} @ ${p.toPrecision(6)} (close: converged)`;
      } else {
        msg = roll < 0.15 ? `✗ ${a.id} ${side} ${sym}: weekly fee budget would be exceeded` : `✓ ${a.id} ${side} ${size} ${sym} @ ${p.toPrecision(6)} (open (profit): net APR ${(15 + r() * 30).toFixed(1)}%)`;
      }
      if (roll > 0.97) msg = `FSVO ${sym} ${TIMEFRAMES[Math.floor(r() * TIMEFRAMES.length)]} -> ${r() < 0.5 ? "long" : "short"}`;
      out.push({ ts, msg });
    }
  }
  return [...mem.events.filter((e) => now - e.ts < 3_600_000), ...out].sort((x, y) => y.ts - x.ts).slice(0, 80);
}

/* ---------- public ---------- */

export function demoState(now = Date.now()): DeskState {
  const accts = accountsGrid();
  const fundingOpps = scanFunding(now);
  const spreadOpps = scanSpread(now);
  const { fundingPairs, spreadPairs } = pairsFor(accts, fundingOpps, now);
  const accounts = buildAccounts(accts, fundingPairs, spreadPairs, now);
  const sum = (k: "realizedPnlUsd" | "unrealizedPnlUsd" | "fundingUsd" | "feesUsd" | "volumeUsd") => accounts.reduce((s, a) => s + a[k], 0);
  const errors: Record<string, string> = {};
  if (Math.floor(now / 90_000) % 4 === 1) errors["lighter:XPL"] = "Error: HTTP 429 Too Many Requests (lighter /orderBookOrders)";
  return {
    ts: now,
    mode: { mock: true, liveTrading: false, dryRun: true, killSwitch: mem.kill },
    totals: {
      realizedPnlUsd: sum("realizedPnlUsd"), unrealizedPnlUsd: sum("unrealizedPnlUsd"), fundingUsd: sum("fundingUsd"),
      feesUsd: sum("feesUsd"), volumeUsd: sum("volumeUsd"), activeAccounts: accounts.filter((a) => a.active).length, totalAccounts: accounts.length,
    },
    fundingOpps: fundingOpps.slice(0, 30),
    spreadOpps: spreadOpps.slice(0, 30),
    fundingPairs,
    spreadPairs,
    fsvo: fsvoMatrix(now),
    accounts,
    events: eventsFor(accts, now),
    errors,
  };
}

const POINT_RULES: Record<string, (e: Omit<PointsEntry, "points">, r: () => number) => number> = {
  pacifica: (e, r) => (e.volumeUsd / 1000) * 0.9 + e.avgOpenInterestUsd * 0.004 + (r() - 0.5) * 30,
  lighter: (e, r) => (e.makerVolumeUsd / 1000) * 2.1 + (e.volumeUsd / 1000) * 0.2 + (r() - 0.5) * 25,
  hyperliquid: (e, r) => e.feesUsd * 11 + (r() - 0.5) * 18,
  variational: (e, r) => e.activeDays * 40 + e.tradeCount * 0.6 + (r() - 0.5) * 40,
};

function seededPoints(now: number): PointsEntry[] {
  const accts = accountsGrid();
  const out: PointsEntry[] = [];
  const thisWeek = Date.parse(`${weekStart(new Date(now))}T00:00:00Z`);
  for (let w = 6; w >= 1; w--) {
    const week = new Date(thisWeek - w * 7 * 86_400_000).toISOString().slice(0, 10);
    for (const venue of Object.keys(POINT_RULES)) {
      const pool = accts.filter((a) => a.venue === venue).slice(0, 5);
      for (const a of pool) {
        const r = rng(hash(`${week}:${a.id}`));
        const volumeUsd = Math.round(8000 + r() * 60000);
        const makerVolumeUsd = Math.round(volumeUsd * (a.strategy === "market_making" ? 0.85 + r() * 0.1 : r() * 0.4));
        const feesUsd = +(((volumeUsd - makerVolumeUsd) * (TAKER[venue] ?? 0.0002)) + makerVolumeUsd * (MAKER[venue] ?? 0.0001)).toFixed(2);
        const base = {
          week, accountId: a.id, wallet: a.wallet, venue, strategy: a.strategy,
          volumeUsd, makerVolumeUsd, avgOpenInterestUsd: Math.round(200 + r() * 1800), feesUsd,
          pnlUsd: +((r() - 0.45) * 40).toFixed(2), tradeCount: Math.round(20 + r() * 400), activeDays: 3 + Math.floor(r() * 5),
        };
        out.push({ ...base, points: Math.max(0, Math.round(POINT_RULES[venue](base, r))) });
      }
    }
  }
  return out;
}

export function demoPoints(now = Date.now()): PointsEntry[] {
  return [...seededPoints(now), ...mem.points];
}

export const demoPointsModel = (now = Date.now()) => fitAll(demoPoints(now));
export const demoPointsCsv = (now = Date.now()) => toCsv(demoPoints(now));

export function demoPointsDraft(now = Date.now()) {
  const s = demoState(now);
  return s.accounts.map((a) => ({
    week: weekStart(new Date(now)), accountId: a.id, wallet: a.wallet, venue: a.venue, strategy: a.strategy,
    volumeUsd: a.volumeUsd, makerVolumeUsd: a.makerVolumeUsd, feesUsd: a.feesUsd, pnlUsd: a.realizedPnlUsd + a.fundingUsd - a.feesUsd, points: null,
  }));
}
