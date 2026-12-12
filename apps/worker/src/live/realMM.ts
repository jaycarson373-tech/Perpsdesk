import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { OrderBook } from "../types.js";
import { computeQuotes, MMState, type MMParams } from "../strategies/marketMaker.js";
import { getJson, n } from "../venues/http.js";
import { realLevels } from "../venues/real.js";
import { RealExec, summarizeReport, type RealCmd } from "./realExec.js";

/**
 * Live market maker for REAL (real.xyz). Testnet by default; mainnet needs REAL_NETWORK=mainnet AND the authorization
 * phrase in REAL_ALLOW_MAINNET (checked here and again inside the Rust signer).
 *
 * Every tick (>= 2s): read the book, our resting orders and our position from REAL's public indexer, quote with the
 * "as" model (microprice fair value, vol-scaled spread, inventory lean, toxicity pull), and if the quotes moved past the
 * requote tolerance, cancel-and-replace in ONE signed transaction: cancel all our orders in that market, then post-only
 * GTC bid + ask. Post-only never takes, so we never trade against ourselves or anyone else as taker.
 *
 * Guards: REAL_MM_LIVE must be "true" or it only logs what it would send (dry run). Per-order USD cap (also enforced in
 * the signer), max position USD (past it only the reducing side quotes, reduce-only), daily loss cap (cancel all + stop),
 * kill file <DATA_DIR>/REAL_KILL (cancel all + stop), Ctrl+C (cancel all + stop). Audit row before every send.
 */
const Env = z.object({
  REAL_NETWORK: z.enum(["testnet", "mainnet"]).default("testnet"),
  REAL_ALLOW_MAINNET: z.string().optional(),
  // "auto": boot the signer once to read the key's address, then look the trading account up on REAL's indexer.
  REAL_ACCOUNT_ID: z.string().regex(/^(0x[0-9a-fA-F]{64}|auto)$/, "REAL_ACCOUNT_ID must be your 0x + 64 hex trading account id, or auto").default("auto"),
  REAL_MM_LIVE: z.enum(["true", "false"]).default("false"),
  REAL_MM_MARKETS: z.string().default("ETH-USDT"),
  REAL_MM_BLOCKED: z.string().default("BTC-USDT,BTC-USDT-HL"),
  REAL_MM_ORDER_USD: z.coerce.number().positive().default(11),
  REAL_MM_MAX_POS_USD: z.coerce.number().positive().default(40),
  REAL_MM_DAILY_LOSS_USD: z.coerce.number().positive().default(10),
  REAL_MM_TICK_MS: z.coerce.number().int().min(2000).default(3000),
  REAL_MM_HALF_SPREAD_BPS: z.coerce.number().min(0.5).default(3),
  REAL_MM_GAMMA: z.coerce.number().min(0).default(1),
  REAL_MM_VOL_MULT: z.coerce.number().min(0).default(3),
  REAL_MM_TOXICITY: z.enum(["true", "false"]).default("true"),
  REAL_MAX_ORDER_USD: z.coerce.number().positive().default(25),
  // "as" = the two-sided microprice quoter. "wick" = wick catcher: a post-only ladder at fixed bps around REAL's mark
  // (oracle) price that only fills when someone sweeps the thin book, then a fast exit once price is back near mark.
  REAL_MM_MODE: z.enum(["as", "wick"]).default("as"),
  REAL_WICK_LEVELS_BPS: z.string().default("15,20,25"),
  REAL_WICK_SIZE_MULTS: z.string().default("1,1,1"),
  REAL_WICK_EXIT_BPS: z.coerce.number().min(0).default(3),
  REAL_WICK_STOP_BPS: z.coerce.number().positive().default(40),
  REAL_WICK_MAX_HOLD_S: z.coerce.number().positive().default(120),
  REAL_WICK_REQUOTE_BPS: z.coerce.number().positive().default(3),
  // One of your other accounts' stops within this many bp of mark switches off the side of our ladder it would hit.
  REAL_WICK_OWN_STOP_NEAR_BPS: z.coerce.number().positive().default(100),
  // "full": also keep off the side your open positions' closes and nearby stops would hit. "orders": only never price
  // through your other accounts' resting orders (both ladder sides stay on; a big market close of yours can then fill us).
  // "off": ignore your other accounts entirely (an accidental match with them is fine; the bot never aims at them).
  REAL_WICK_GUARD: z.enum(["full", "orders", "off"]).default("off"),
  // Size off equity like quanticular: each side's whole ladder = equity x this (e.g. 300 = 300x), split by
  // REAL_WICK_SIZE_MULTS, re-sized every requote so it compounds. Capped under the market's max leverage. 0 = use $ sizes.
  REAL_WICK_EQUITY_X: z.coerce.number().min(0).default(0),
  // Jay's OTHER REAL account ids (comma separated). Wick mode shares markets with them but never prices an order that can
  // match theirs and pulls the side their nearby stops would hit; the "as" quoter stays out of markets they use.
  REAL_OWN_ACCOUNTS: z.string().default(""),
  REAL_EXEC_BIN: z.string().optional(),
  DATA_DIR: z.string().default("./data"),
});
export type RealMMEnv = z.infer<typeof Env>;

const INDEXER = { testnet: "https://indexer.api.testnet.real.xyz/api/v1", mainnet: "https://indexer.api.real.xyz/api/v1" };
const MAINNET_PHRASE = "yes-i-authorize-mainnet";

interface Market { id: string; symbol: string; price: string; order_rules?: { tick_size?: string; lot_size?: string; min_order_value?: string }; fees?: { maker_rates?: string[] }; trading_mode?: { effective_mode?: string }; risk_engine?: { max_leverage?: string }; protections?: { max_position_notional?: string } }
interface IdxOrder { id: string; side: "Buy" | "Sell"; price: string | null; remaining_quantity: string; status: string; type: string; conditional: unknown; client_order_id?: string | null; market_id?: string }
interface IdxAccount { realised_pnl: string; unrealised_pnl?: string | null; equity?: string | null; can_trade: boolean }
interface IdxPosition { market_id: string; size: string; direction: "Long" | "Short" | null; realised_pnl: string; live_values?: { unrealised_pnl?: string | null; mark_price?: string | null } | null }

export interface Rules { tick: number; lot: number; minUsd: number }
export const roundDown = (x: number, step: number) => Math.floor(x / step + 1e-9) * step;
export const roundUp = (x: number, step: number) => Math.ceil(x / step - 1e-9) * step;
const decimals = (step: number) => Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
export const fmt = (x: number, step: number) => x.toFixed(decimals(step));

/** Removes our own resting orders from the public book so we quote off everyone else. */
export function bookWithoutOurs(all: IdxOrder[], ours: IdxOrder[], venue: string, symbol: string): OrderBook {
  const mine = new Set(ours.map((o) => o.id));
  return { venue, symbol, ...realLevels(all.filter((o) => !mine.has(o.id)) as Parameters<typeof realLevels>[0]), ts: Date.now() };
}

export interface Side { px: number; qty: number; reduceOnly: boolean }
export interface Plan { bid?: Side; ask?: Side; note: string }

/**
 * Desired quotes for one market. Prices snap away from the touch-crossing side (bid down, ask up) and never cross the
 * other side's best price (post-only would reject). Size is orderUsd at the quote, rounded to the lot, never below
 * the market's minimum. Past maxPosUsd only the reducing side quotes, reduce-only.
 */
export function planQuotes(book: OrderBook, posBase: number, rules: Rules, p: MMParams, cfg: { orderUsd: number; maxPosUsd: number }, state: MMState, tick: number): Plan {
  const bestBid = book.bids[0]?.[0], bestAsk = book.asks[0]?.[0];
  if (!bestBid || !bestAsk) return { note: "no book" };
  const q = computeQuotes(book, posBase, p, 0, state, tick);
  if (!q) return { note: "no quotes" };
  const mid = (bestBid + bestAsk) / 2;
  const posUsd = posBase * mid;
  const out: Plan = { note: q.note ?? "" };
  const size = (px: number) => {
    let s = roundDown(cfg.orderUsd / px, rules.lot);
    if (s * px < rules.minUsd) s = roundUp(rules.minUsd / px, rules.lot);
    return s;
  };
  const full = posUsd >= cfg.maxPosUsd, fullShort = posUsd <= -cfg.maxPosUsd;
  if (q.bidSize > 0 && !full) {
    const px = Math.min(roundDown(q.bidPx, rules.tick), roundDown(bestAsk - rules.tick, rules.tick));
    out.bid = { px, qty: size(px), reduceOnly: false };
  }
  if (q.askSize > 0 && !fullShort) {
    const px = Math.max(roundUp(q.askPx, rules.tick), roundUp(bestBid + rules.tick, rules.tick));
    out.ask = { px, qty: size(px), reduceOnly: false };
  }
  // Over the cap: quote only the side that brings us back, sized to what we hold.
  if (full) { const px = out.ask?.px ?? roundUp(q.askPx, rules.tick); out.ask = { px, qty: Math.min(size(px), roundDown(posBase, rules.lot)), reduceOnly: true }; }
  if (fullShort) { const px = out.bid?.px ?? roundDown(q.bidPx, rules.tick); out.bid = { px, qty: Math.min(size(px), roundDown(-posBase, rules.lot)), reduceOnly: true }; }
  for (const k of ["bid", "ask"] as const) if (out[k] && !(out[k]!.qty > 0)) delete out[k];
  return out;
}

/** True when what rests differs enough from the plan to be worth a cancel-replace. */
export function needsRequote(resting: { bid?: Side; ask?: Side }, plan: Plan, tolBps: number): boolean {
  for (const k of ["bid", "ask"] as const) {
    const a = resting[k], b = plan[k];
    if (!a !== !b) return true;
    if (a && b && (Math.abs(a.px - b.px) / b.px > tolBps / 1e4 || Math.abs(a.qty - b.qty) > 1e-12 || a.reduceOnly !== b.reduceOnly)) return true;
  }
  return false;
}

export interface WickOrder { side: "buy" | "sell"; px: number; qty: number; postOnly: boolean; reduceOnly: boolean; tag: string }
export interface WickCfg { levelsBps: number[]; sizeMults: number[]; orderUsd: number; maxPosUsd: number; exitBps: number; stopBps: number; maxHoldMs: number; maxOrderUsd: number }
export interface WickPos { base: number; openMark: number; openedAt: number }

/** Splits a quantity into chunks whose notional stays under the signer's per-order cap. */
export function chunks(qty: number, px: number, capUsd: number, lot: number): number[] {
  const per = Math.max(lot, roundDown((capUsd * 0.98) / px, lot));
  const out: number[] = [];
  let left = roundDown(qty, lot);
  while (left > 1e-12) { const q = Math.min(per, left); out.push(Number(q.toFixed(12))); left = Number((left - q).toFixed(12)); }
  return out;
}

/**
 * Wick catcher, one market. Flat: post-only buys at mark - L bps and sells at mark + L bps for each level (cumulative size
 * capped at maxPosUsd). In a position: exit as taker (reduce-only, not post-only, at the best opposite price) once that
 * price is within exitBps of mark, or once held past maxHoldMs, or once mark moved stopBps against where it was when we
 * got filled. Otherwise rest a reduce-only post-only exit at mark and keep the same-side ladder while under maxPosUsd.
 */
export function planWick(book: OrderBook, mark: number, pos: WickPos, rules: Rules, cfg: WickCfg, now: number): { orders: WickOrder[]; note: string } {
  const bestBid = book.bids[0]?.[0], bestAsk = book.asks[0]?.[0];
  if (!(mark > 0) || !bestBid || !bestAsk) return { orders: [], note: "no mark or book" };
  const size = (px: number, usd: number) => {
    let q = roundDown(usd / px, rules.lot);
    if (q * px < rules.minUsd) q = roundUp(rules.minUsd / px, rules.lot);
    return q;
  };
  const ladder = (side: "buy" | "sell", usedUsd: number) => {
    const out: WickOrder[] = [];
    let used = usedUsd;
    cfg.levelsBps.forEach((bps, i) => {
      const usd = cfg.orderUsd * (cfg.sizeMults[i] ?? 1);
      if (used + usd > cfg.maxPosUsd + 1e-9) return;
      const px = side === "buy" ? roundDown(mark * (1 - bps / 1e4), rules.tick) : roundUp(mark * (1 + bps / 1e4), rules.tick);
      if (side === "buy" ? px >= bestAsk : px <= bestBid) return; // would take: post-only would reject it anyway
      const q = size(px, usd);
      if (q > 0) { out.push({ side, px, qty: q, postOnly: true, reduceOnly: false, tag: `${side[0]}L${bps}` }); used += q * px; }
    });
    return out;
  };
  const b = pos.base;
  if (Math.abs(b) * mark < Math.max(rules.minUsd, 0.01) && Math.abs(b) < rules.lot) {
    return { orders: [...ladder("buy", 0), ...ladder("sell", 0)], note: "flat: ladder both sides" };
  }
  const long = b > 0;
  const qty = roundDown(Math.abs(b), rules.lot);
  const exitSide = long ? "sell" : "buy";
  const touch = long ? bestBid : bestAsk; // where a taker exit fills
  const gapBps = ((long ? mark - touch : touch - mark) / mark) * 1e4; // how far the exit price is from fair (+ = worse)
  const adverseBps = ((long ? pos.openMark - mark : mark - pos.openMark) / pos.openMark) * 1e4;
  const held = now - pos.openedAt;
  const why = gapBps <= cfg.exitBps ? `back near mark (${gapBps.toFixed(1)}bp)` : held > cfg.maxHoldMs ? `held ${(held / 1000).toFixed(0)}s` : adverseBps > cfg.stopBps ? `mark moved ${adverseBps.toFixed(1)}bp against` : "";
  if (why && qty > 0) {
    // Taker exit, capped so a thin book can't fill us far from mark: never worse than 2x stopBps from mark.
    const cap = long ? roundDown(mark * (1 - (2 * cfg.stopBps) / 1e4), rules.tick) : roundUp(mark * (1 + (2 * cfg.stopBps) / 1e4), rules.tick);
    const px = long ? Math.max(touch, cap) : Math.min(touch, cap);
    return { orders: chunks(qty, px, cfg.maxOrderUsd, rules.lot).map((q, i) => ({ side: exitSide, px, qty: q, postOnly: false, reduceOnly: true, tag: `exit${i}` })), note: `exit ${long ? "long" : "short"} ${qty}: ${why}` };
  }
  // Waiting for reversion: rest the exit at mark (maker), keep averaging in on the same side while under the cap.
  const restPx = long ? Math.max(roundUp(mark, rules.tick), roundUp(bestBid + rules.tick, rules.tick)) : Math.min(roundDown(mark, rules.tick), roundDown(bestAsk - rules.tick, rules.tick));
  const rest = chunks(qty, restPx, cfg.maxOrderUsd, rules.lot).map((q, i) => ({ side: exitSide, px: restPx, qty: q, postOnly: true, reduceOnly: true, tag: `rest${i}` }) as WickOrder);
  return { orders: [...rest, ...ladder(long ? "buy" : "sell", Math.abs(b) * mark)], note: `${long ? "long" : "short"} ${qty}, waiting (gap ${gapBps.toFixed(1)}bp, held ${(held / 1000).toFixed(0)}s)` };
}

/**
 * What Jay's other accounts have in one market, so the bot can share the market without ever trading against them:
 * their best resting bid/ask (we never sell at or under their bid, never buy at or over their ask) and whether one of
 * their pending stops is close enough to fire into our ladder (a buy stop near mark would market-buy into our sells).
 */
export interface OwnGuard { bidMax: number; askMin: number; noSells: boolean; noBuys: boolean; why: string }
type OwnOrder = { market_id?: string; status: string; side: "Buy" | "Sell"; price: string | null; conditional: unknown };
export function ownGuard(marketId: string, orders: OwnOrder[], mark: number, nearBps: number, positions: { market_id: string; size: string; direction: "Long" | "Short" | null }[] = []): OwnGuard {
  const g: OwnGuard = { bidMax: 0, askMin: Infinity, noSells: false, noBuys: false, why: "" };
  // An open position will be closed by a market order some time (a click, a stop, a liquidation). Closing a short buys,
  // so keep our sells off; closing a long sells, so keep our buys off. Then no close of Jay's can ever fill against us.
  for (const p of positions) {
    if (p.market_id !== marketId || !(Math.abs(n(p.size)) > 0)) continue;
    if (p.direction === "Short") { g.noSells = true; g.why += "own short open; "; }
    if (p.direction === "Long") { g.noBuys = true; g.why += "own long open; "; }
  }
  for (const o of orders) {
    if (o.market_id !== marketId || !(o.status === "Active" || o.status === "Pending")) continue;
    const c = o.conditional as { trigger_price?: string | null } | null;
    if (c) {
      const t = n(c.trigger_price);
      // A stop with no fixed trigger (trailing) or one near mark could fire any moment: keep that side of our ladder off.
      if (!(t > 0) || Math.abs(t / mark - 1) * 1e4 <= nearBps) {
        if (o.side === "Buy") g.noSells = true; else g.noBuys = true;
        g.why += `${o.side.toLowerCase()} stop ${t > 0 ? `@${t}` : "(trailing)"} near; `;
      }
      continue;
    }
    const px = n(o.price);
    if (!(px > 0)) continue;
    if (o.side === "Buy") g.bidMax = Math.max(g.bidMax, px); else g.askMin = Math.min(g.askMin, px);
  }
  return g;
}

/** Drops or reprices our orders so none can match one of Jay's other accounts. Exits (reduce-only) are repriced, not dropped. */
export function applyOwnGuard(orders: WickOrder[], g: OwnGuard, tick: number): WickOrder[] {
  const out: WickOrder[] = [];
  for (const o of orders) {
    if (o.side === "sell") {
      if (g.noSells && !o.reduceOnly) continue;
      if (o.px <= g.bidMax) { if (!o.reduceOnly) continue; out.push({ ...o, px: roundUp(g.bidMax + tick, tick) }); continue; }
    } else {
      if (g.noBuys && !o.reduceOnly) continue;
      if (o.px >= g.askMin) { if (!o.reduceOnly) continue; out.push({ ...o, px: roundDown(g.askMin - tick, tick) }); continue; }
    }
    out.push(o);
  }
  return out;
}

/** Equity sizing: one side's whole ladder is sideUsd, split by the level size multipliers, never past the venue's max position. */
export function wickSizes(sideUsd: number, cfg: Pick<WickCfg, "levelsBps" | "sizeMults">, venueMaxPosUsd: number): { orderUsd: number; maxPosUsd: number } {
  const cap = venueMaxPosUsd > 0 ? Math.min(sideUsd, venueMaxPosUsd * 0.95) : sideUsd;
  const sum = cfg.levelsBps.reduce((a, _, i) => a + (cfg.sizeMults[i] ?? 1), 0) || 1;
  return { orderUsd: cap / sum, maxPosUsd: cap };
}

export async function runRealMM(raw: NodeJS.ProcessEnv = process.env, log: (m: string) => void = (m) => console.log(`${new Date().toISOString()} ${m}`)) {
  const env = Env.parse(raw);
  if (!raw.REAL_PRIVATE_KEY && !(raw.REAL_KEYSTORE && raw.REAL_KEY_ALIAS)) throw new Error("no key: set REAL_PRIVATE_KEY or REAL_KEYSTORE + REAL_KEY_ALIAS in this process's env (never in chat or git)");
  if (env.REAL_NETWORK === "mainnet" && env.REAL_ALLOW_MAINNET !== MAINNET_PHRASE) throw new Error("mainnet refused: needs Jay's explicit go (REAL_ALLOW_MAINNET phrase)");
  // Size caps: testnet money is free, so testnet can size up; mainnet keeps the small caps until Jay raises them in code.
  if (env.REAL_NETWORK === "mainnet" && (env.REAL_MM_ORDER_USD > 100 || env.REAL_MM_MAX_POS_USD > 1000 || env.REAL_MM_DAILY_LOSS_USD > 200 || env.REAL_MAX_ORDER_USD > 100)) throw new Error("mainnet size caps: order <= $100, max position <= $1000, daily loss <= $200, signer per-order <= $100");
  if (env.REAL_NETWORK === "mainnet" && env.REAL_WICK_EQUITY_X > 0) throw new Error("REAL_WICK_EQUITY_X is testnet only");
  const live = env.REAL_MM_LIVE === "true";
  const base = INDEXER[env.REAL_NETWORK];
  const binPath = env.REAL_EXEC_BIN ?? join(process.cwd(), "..", "..", "tools", "real-exec", "target", "release", process.platform === "win32" ? "real-exec.exe" : "real-exec");
  let account = env.REAL_ACCOUNT_ID.toLowerCase();
  if (account === "auto") {
    // Boot the signer with a placeholder account just to learn the key's address; it sends nothing.
    const probe = new RealExec(binPath, { ...raw, REAL_ACCOUNT_ID: `0x${"0".repeat(64)}`, REAL_ALLOWED_MARKETS: "0xnone", REAL_MAX_ORDER_USD: "1" });
    const b = await probe.start();
    probe.stop();
    const addr = String(b.address ?? "").toLowerCase();
    if (!/^0x[0-9a-f]{64}$/.test(addr)) throw new Error(`could not read the key's address from real-exec (${b.error ?? "no address"})`);
    const found = (await getJson<{ data: { id: string }[] }>(`${base}/accounts?f%5Baddress%5D=${addr}`)).data;
    if (found.length !== 1) throw new Error(`REAL has ${found.length} trading accounts for this key's address ${addr.slice(0, 10)}…: set REAL_ACCOUNT_ID to the one to use`);
    account = found[0].id.toLowerCase();
    log(`REAL_ACCOUNT_ID=auto -> ${account}`);
  }
  raw = { ...raw, REAL_ACCOUNT_ID: account };
  const dir = join(env.DATA_DIR, "real-live");
  mkdirSync(dir, { recursive: true });
  const audit = (row: object) => appendFileSync(join(dir, "audit.jsonl"), `${JSON.stringify({ ts: new Date().toISOString(), network: env.REAL_NETWORK, live, ...row })}\n`);
  const killFile = join(env.DATA_DIR, "REAL_KILL");

  const blocked = new Set(env.REAL_MM_BLOCKED.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean));
  const wanted = env.REAL_MM_MARKETS.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
  const all = (await getJson<{ data: Market[] }>(`${base}/markets`)).data;
  const markets = wanted.map((sym) => {
    if (blocked.has(sym)) throw new Error(`${sym} is in REAL_MM_BLOCKED`);
    const m = all.find((x) => x.symbol.toUpperCase() === sym);
    if (!m) throw new Error(`unknown REAL market ${sym}`);
    return m;
  });

  const bin = binPath;
  const own = env.REAL_OWN_ACCOUNTS.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  for (const o of own) if (!/^0x[0-9a-f]{64}$/.test(o)) throw new Error(`REAL_OWN_ACCOUNTS: ${o.slice(0, 12)}… is not a 0x + 64 hex account id`);
  if (own.includes(account)) throw new Error("REAL_OWN_ACCOUNTS must list your OTHER accounts, not this one");
  const guardOn = env.REAL_MM_MODE !== "wick" || env.REAL_WICK_GUARD !== "off";
  if (env.REAL_MM_MODE === "wick" && guardOn && own.length === 0) throw new Error("REAL_WICK_GUARD full/orders needs REAL_OWN_ACCOUNTS (your other REAL account ids); or set REAL_WICK_GUARD=off");
  const eqX = env.REAL_MM_MODE === "wick" ? env.REAL_WICK_EQUITY_X : 0;
  const signerCap = eqX > 0 ? Math.max(env.REAL_MAX_ORDER_USD, 2_000_000) : env.REAL_MAX_ORDER_USD;
  const wickCfg: WickCfg = {
    levelsBps: env.REAL_WICK_LEVELS_BPS.split(",").map(Number).filter((x) => x > 0),
    sizeMults: env.REAL_WICK_SIZE_MULTS.split(",").map(Number),
    orderUsd: env.REAL_MM_ORDER_USD, maxPosUsd: env.REAL_MM_MAX_POS_USD, exitBps: env.REAL_WICK_EXIT_BPS,
    stopBps: env.REAL_WICK_STOP_BPS, maxHoldMs: env.REAL_WICK_MAX_HOLD_S * 1000, maxOrderUsd: signerCap,
  };
  if (env.REAL_MM_MODE === "wick" && eqX === 0 && wickCfg.sizeMults.some((x, i) => i < wickCfg.levelsBps.length && x * env.REAL_MM_ORDER_USD > env.REAL_MAX_ORDER_USD)) throw new Error("a wick level is bigger than REAL_MAX_ORDER_USD: lower REAL_WICK_SIZE_MULTS or REAL_MM_ORDER_USD");
  const exec = new RealExec(bin, { ...raw, REAL_ALLOWED_MARKETS: markets.map((m) => m.id).join(","), REAL_MAX_ORDER_USD: String(signerCap) });
  const acct = (await getJson<{ data: IdxAccount }>(`${base}/accounts/${account}`)).data;
  if (!acct.can_trade) {
    if (live) throw new Error(`REAL says account ${account.slice(0, 10)}… cannot trade right now`);
    log(`warning: REAL says account ${account.slice(0, 10)}… cannot trade right now (dry run continues)`);
  }
  const boot = await exec.start();
  const health = await exec.call("health");
  if (!health.ok) throw new Error(`real-exec health: ${health.error}`);
  log(`REAL ${env.REAL_NETWORK} ${live ? "LIVE" : "DRY RUN (REAL_MM_LIVE=false: nothing is sent)"} | signer ${String(boot.address).slice(0, 10)}… account ${account.slice(0, 10)}… chain ${health.chainId} | ${markets.map((m) => m.symbol).join(", ")} | mode ${env.REAL_MM_MODE}${env.REAL_MM_MODE === "wick" ? ` levels ${wickCfg.levelsBps.join("/")}bp x${wickCfg.sizeMults.join("/")}, exit ${wickCfg.exitBps}bp, stop ${wickCfg.stopBps}bp, max hold ${env.REAL_WICK_MAX_HOLD_S}s, ${guardOn ? `guarding ${own.length} other account(s)` : "other accounts ignored"}` : ""} | ${eqX > 0 ? `sizing ${eqX}x equity per side (compounding)` : `$${env.REAL_MM_ORDER_USD}/order, max pos $${env.REAL_MM_MAX_POS_USD}`}, daily loss cap $${env.REAL_MM_DAILY_LOSS_USD}`);

  let seq = 0;
  const send = async (why: string, cmds: RealCmd[]) => {
    const requestId = `pd-${Date.now().toString(36)}-${++seq}`;
    audit({ requestId, why, cmds });
    if (!live) { log(`dry run, would send ${requestId}: ${why}`); return true; }
    const r = await exec.call("batch", { requestId, cmds });
    const s = r.ok ? summarizeReport(r.report) : undefined;
    audit({ requestId, result: r.ok ? s : { error: r.error } });
    if (!r.ok || !s?.success) { log(`send failed ${requestId}: ${r.error ?? s?.errors.join("; ")}`); return false; }
    if (s.rejected.length) log(`rejected: ${s.rejected.join(" | ")}`);
    if (s.trades) log(`${s.trades} immediate trade(s) on ${requestId}`);
    return true;
  };
  const cancelAll = (why: string) => send(why, markets.map((m) => ({ t: "cancel" as const, market: m.id })));

  // Reconcile on boot: start from a clean slate in every market we run.
  await cancelAll("boot: cancel any orders left from a previous run");

  const statePath = join(dir, "state.json");
  const day = () => new Date().toISOString().slice(0, 10);
  let st: { day: string; baselineUsd: number | null } = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : { day: day(), baselineUsd: null };
  const mm = new Map(markets.map((m) => [m.id, new MMState()]));
  const lastPos = new Map<string, number>();
  const resting = new Map<string, { bid?: Side; ask?: Side }>();
  const wickPos = new Map<string, WickPos>();
  const wickRest = new Map<string, { mark: number; base: number; sig: string; exit: boolean }>();
  const busyLog = new Map<string, number>();
  let stopping = false;
  const stop = async (why: string) => {
    if (stopping) return;
    stopping = true;
    log(`stopping: ${why}`);
    if (!(await cancelAll(`stop: ${why}`)) && live) {
      // The signer died (old Windows Ctrl+C behaviour, a crash): start a fresh one just to pull our orders.
      try { await exec.start(); await cancelAll(`stop retry: ${why}`); } catch (e) { log(`could not cancel on stop (${(e as Error).message}): orders may still rest, they are cancelled on next start`); }
    }
    exec.stop();
  };
  process.once("SIGINT", () => void stop("Ctrl+C").then(() => process.exit(0)));

  for (let tick = 0; !stopping; tick++) {
    const t0 = Date.now();
    try {
      if (existsSync(killFile)) { await stop(`kill file ${killFile}`); break; }
      const [accR, posR, ordR] = await Promise.all([
        getJson<{ data: IdxAccount }>(`${base}/accounts/${account}`).then((r) => r.data),
        getJson<{ data: IdxPosition[] }>(`${base}/positions/live?f%5Baccount_ids%5D=${account}&p%5Bs%5D=100`),
        getJson<{ data: IdxOrder[] }>(`${base}/accounts/${account}/orders?f%5Bstatuses%5D=Active&p%5Bs%5D=100`),
      ]);
      // Daily loss: the account's lifetime realised PnL (net of fees and funding) + unrealised, vs the day's first reading.
      // Deposits and withdrawals don't move it.
      const pnl = n(accR.realised_pnl) + (n(accR.unrealised_pnl) || 0);
      if (!Number.isFinite(pnl)) {
        // No PnL reading means no loss cap: never quote blind. Pull everything and wait for the next tick.
        log("no PnL reading from REAL's indexer this tick: orders pulled, not quoting");
        if (live) { await cancelAll("no PnL reading: loss cap can't be checked"); resting.clear(); }
        await new Promise((r) => setTimeout(r, env.REAL_MM_TICK_MS));
        continue;
      }
      if (st.day !== day() || st.baselineUsd === null) { st = { day: day(), baselineUsd: pnl }; writeFileSync(statePath, JSON.stringify(st)); }
      const dayPnl = pnl - (st.baselineUsd ?? pnl);
      if (dayPnl < -env.REAL_MM_DAILY_LOSS_USD) { await stop(`daily loss ${dayPnl.toFixed(2)} past cap ${env.REAL_MM_DAILY_LOSS_USD}`); break; }

      const ownData = guardOn && own.length ? await Promise.all(own.map(async (o) => ({
        orders: (await getJson<{ data: IdxOrder[] }>(`${base}/accounts/${o}/orders?f%5Bstatuses%5D=Active,Pending&p%5Bs%5D=500`)).data,
        positions: (await getJson<{ data: IdxPosition[] }>(`${base}/positions/live?f%5Baccount_ids%5D=${o}&p%5Bs%5D=100`)).data,
      }))) : [];
      const marks = env.REAL_MM_MODE === "wick" ? new Map((await getJson<{ data: Market[] }>(`${base}/markets`)).data.map((x) => [x.id, x])) : new Map<string, Market>();
      for (const m of markets) {
        if ((m.trading_mode?.effective_mode ?? "ContinuousTrading") !== "ContinuousTrading") continue;
        if (env.REAL_MM_MODE !== "wick" && ownData.some((d) => d.orders.some((o) => o.market_id === m.id) || d.positions.some((p) => p.market_id === m.id && Math.abs(n(p.size)) > 0))) {
          // The two-sided quoter has no per-price guard, so it keeps the old rule: stay out of markets your other accounts use.
          if (Date.now() - (busyLog.get(m.id) ?? 0) > 300_000) { log(`${m.symbol}: one of your other accounts is active here, so not quoting (no self-trade)`); busyLog.set(m.id, Date.now()); }
          if (resting.has(m.id) || ordR.data.some((o) => o.market_id === m.id)) { await send(`${m.symbol}: own account active, pull quotes`, [{ t: "cancel", market: m.id }]); resting.delete(m.id); }
          continue;
        }
        if (env.REAL_MM_MODE === "wick") {
          const fresh = marks.get(m.id) ?? m;
          if ((fresh.trading_mode?.effective_mode ?? "ContinuousTrading") !== "ContinuousTrading") continue;
          const rules: Rules = { tick: n(fresh.order_rules?.tick_size), lot: n(fresh.order_rules?.lot_size), minUsd: n(fresh.order_rules?.min_order_value) || 0 };
          const mark = n(fresh.price);
          const book = await getJson<{ data: IdxOrder[] }>(`${base}/markets/${m.id}/orderbook`);
          const ours = ordR.data.filter((o) => o.market_id === m.id);
          const clean = bookWithoutOurs(book.data, ours, "real", m.symbol);
          const pos = posR.data.find((p) => p.market_id === m.id);
          const posBase = pos ? (pos.direction === "Short" ? -1 : 1) * n(pos.size) : 0;
          const prevW = wickPos.get(m.id);
          let wp: WickPos;
          if (Math.abs(posBase) < 1e-12) { wp = { base: 0, openMark: mark, openedAt: Date.now() }; }
          else if (!prevW || Math.abs(prevW.base) < 1e-12 || Math.sign(prevW.base) !== Math.sign(posBase)) { wp = { base: posBase, openMark: mark, openedAt: Date.now() }; log(`${m.symbol} wick fill: now ${posBase} @ mark ${mark}`); }
          else { wp = { ...prevW, base: posBase }; if (posBase !== prevW.base) log(`${m.symbol} position ${prevW.base} -> ${posBase}`); }
          if (prevW && Math.abs(prevW.base) > 1e-12 && Math.abs(posBase) < 1e-12) log(`${m.symbol} flat again`);
          wickPos.set(m.id, wp);
          let cfg = wickCfg;
          if (eqX > 0) {
            const eq = n(accR.equity);
            if (!(eq > 0)) { log(`${m.symbol}: no equity reading, not quoting this tick`); continue; }
            const x = Math.min(eqX, (n(fresh.risk_engine?.max_leverage) || eqX) * 0.9);
            const sideUsd = eq * x;
            cfg = { ...wickCfg, ...wickSizes(sideUsd, wickCfg, n(fresh.protections?.max_position_notional)) };
          }
          const raw0 = planWick(clean, mark, wp, rules, cfg, Date.now());
          const guards = ownData.map((d) => env.REAL_WICK_GUARD === "full"
            ? ownGuard(m.id, d.orders, mark, env.REAL_WICK_OWN_STOP_NEAR_BPS, d.positions)
            : ownGuard(m.id, d.orders.filter((o) => !o.conditional), mark, env.REAL_WICK_OWN_STOP_NEAR_BPS, []));
          const g: OwnGuard = guards.reduce((a, b) => ({ bidMax: Math.max(a.bidMax, b.bidMax), askMin: Math.min(a.askMin, b.askMin), noSells: a.noSells || b.noSells, noBuys: a.noBuys || b.noBuys, why: a.why + b.why }), { bidMax: 0, askMin: Infinity, noSells: false, noBuys: false, why: "" });
          const plan = { ...raw0, orders: applyOwnGuard(raw0.orders, g, rules.tick), note: raw0.note + (g.why ? ` | own: ${g.why}` : "") };
          const sig = plan.orders.map((o) => `${o.side}${o.qty}@${o.px}${o.postOnly ? "p" : "t"}`).join(",");
          const was = wickRest.get(m.id);
          const isExit = plan.orders.some((o) => !o.postOnly);
          const moved = was ? Math.abs(mark - was.mark) / mark * 1e4 > env.REAL_WICK_REQUOTE_BPS : true;
          const gone = live && was && !was.exit && ours.length < plan.orders.filter((o) => o.postOnly).length;
          if (!isExit && was && !moved && was.base === posBase && !gone && !was.exit) continue;
          const cid = (s2: string) => `pdw${s2}${Date.now().toString(36)}${seq}`;
          const cmds: RealCmd[] = [{ t: "cancel", market: m.id }, ...plan.orders.map((o) => ({ t: "place" as const, market: m.id, side: o.side, price: fmt(o.px, rules.tick), qty: fmt(o.qty, rules.lot), postOnly: o.postOnly, reduceOnly: o.reduceOnly, clientOrderId: cid(o.tag) }))];
          const why = `${m.symbol} wick | mark ${mark} pos ${posBase} day ${dayPnl >= 0 ? "+" : ""}${dayPnl.toFixed(2)} | ${plan.note} | ${plan.orders.map((o) => `${o.postOnly ? "" : "TAKE "}${o.side} ${fmt(o.qty, rules.lot)}@${fmt(o.px, rules.tick)}`).join(", ") || "no orders"}`;
          if (await send(why, cmds)) { wickRest.set(m.id, { mark, base: posBase, sig, exit: isExit }); if (live) log(why); }
          else wickRest.delete(m.id);
          continue;
        }
        const rules: Rules = { tick: n(m.order_rules?.tick_size), lot: n(m.order_rules?.lot_size), minUsd: n(m.order_rules?.min_order_value) || 0 };
        const book = await getJson<{ data: IdxOrder[] }>(`${base}/markets/${m.id}/orderbook`);
        const ours = ordR.data.filter((o) => o.market_id === m.id);
        const clean = bookWithoutOurs(book.data, ours, "real", m.symbol);
        const state = mm.get(m.id)!;
        state.update(clean);
        const pos = posR.data.find((p) => p.market_id === m.id);
        const posBase = pos ? (pos.direction === "Short" ? -1 : 1) * n(pos.size) : 0;
        const prev = lastPos.get(m.id);
        if (prev !== undefined && posBase !== prev) {
          state.lastFill = { side: posBase > prev ? "buy" : "sell", tick };
          log(`${m.symbol} fill: position ${prev} -> ${posBase}`);
        }
        lastPos.set(m.id, posBase);
        const mid = ((clean.bids[0]?.[0] ?? 0) + (clean.asks[0]?.[0] ?? 0)) / 2;
        const makerBps = Math.max(0, n(m.fees?.maker_rates?.[0]) * 1e4 || 0);
        const p: MMParams = {
          model: "as", halfSpreadBps: env.REAL_MM_HALF_SPREAD_BPS, inventorySkewBps: 0, fsvoBiasBps: 0,
          quoteSizeBase: env.REAL_MM_ORDER_USD / (mid || 1), maxInventoryBase: env.REAL_MM_MAX_POS_USD / (mid || 1),
          makerFeeBps: makerBps, gamma: env.REAL_MM_GAMMA, volMult: env.REAL_MM_VOL_MULT, toxicity: env.REAL_MM_TOXICITY === "true", horizonTicks: 12,
        };
        const plan = planQuotes(clean, posBase, rules, p, { orderUsd: env.REAL_MM_ORDER_USD, maxPosUsd: env.REAL_MM_MAX_POS_USD }, state, tick);
        // What actually rests: if a side filled or vanished, treat it as gone so we requote it.
        const was = resting.get(m.id) ?? {};
        const live2 = !live ? was : {
          bid: was.bid && ours.some((o) => o.side === "Buy") ? was.bid : undefined,
          ask: was.ask && ours.some((o) => o.side === "Sell") ? was.ask : undefined,
        };
        const half = Math.max(env.REAL_MM_HALF_SPREAD_BPS, 1);
        if (!needsRequote(live2, plan, Math.max(0.5, 0.2 * half))) continue;
        const cmds: RealCmd[] = [{ t: "cancel", market: m.id }];
        const cid = (s: string) => `pd${s}${Date.now().toString(36)}${seq}`;
        if (plan.bid) cmds.push({ t: "place", market: m.id, side: "buy", price: fmt(plan.bid.px, rules.tick), qty: fmt(plan.bid.qty, rules.lot), postOnly: true, reduceOnly: plan.bid.reduceOnly, clientOrderId: cid("b") });
        if (plan.ask) cmds.push({ t: "place", market: m.id, side: "sell", price: fmt(plan.ask.px, rules.tick), qty: fmt(plan.ask.qty, rules.lot), postOnly: true, reduceOnly: plan.ask.reduceOnly, clientOrderId: cid("a") });
        const why = `${m.symbol} pos ${posBase} ($${(posBase * mid).toFixed(2)}), day ${dayPnl >= 0 ? "+" : ""}${dayPnl.toFixed(2)} | bid ${plan.bid ? `${fmt(plan.bid.qty, rules.lot)}@${fmt(plan.bid.px, rules.tick)}` : "-"} ask ${plan.ask ? `${fmt(plan.ask.qty, rules.lot)}@${fmt(plan.ask.px, rules.tick)}` : "-"} | ${plan.note}`;
        if (await send(why, cmds)) { resting.set(m.id, { bid: plan.bid, ask: plan.ask }); if (live) log(why); }
        else resting.delete(m.id);
      }
    } catch (e) {
      log(`tick error: ${(e as Error).message}`);
    }
    await new Promise((r) => setTimeout(r, Math.max(0, env.REAL_MM_TICK_MS - (Date.now() - t0))));
  }
}
