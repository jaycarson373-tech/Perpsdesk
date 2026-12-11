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
  REAL_ACCOUNT_ID: z.string().regex(/^0x[0-9a-fA-F]{64}$/, "REAL_ACCOUNT_ID must be your 0x + 64 hex trading account id"),
  REAL_MM_LIVE: z.enum(["true", "false"]).default("false"),
  REAL_MM_MARKETS: z.string().default("ETH-USDT"),
  REAL_MM_BLOCKED: z.string().default("BTC-USDT,BTC-USDT-HL"),
  REAL_MM_ORDER_USD: z.coerce.number().positive().max(100).default(11),
  REAL_MM_MAX_POS_USD: z.coerce.number().positive().max(1000).default(40),
  REAL_MM_DAILY_LOSS_USD: z.coerce.number().positive().max(200).default(10),
  REAL_MM_TICK_MS: z.coerce.number().int().min(2000).default(3000),
  REAL_MM_HALF_SPREAD_BPS: z.coerce.number().min(0.5).default(3),
  REAL_MM_GAMMA: z.coerce.number().min(0).default(1),
  REAL_MM_VOL_MULT: z.coerce.number().min(0).default(3),
  REAL_MM_TOXICITY: z.enum(["true", "false"]).default("true"),
  REAL_MAX_ORDER_USD: z.coerce.number().positive().default(25),
  REAL_EXEC_BIN: z.string().optional(),
  DATA_DIR: z.string().default("./data"),
});
export type RealMMEnv = z.infer<typeof Env>;

const INDEXER = { testnet: "https://indexer.api.testnet.real.xyz/api/v1", mainnet: "https://indexer.api.real.xyz/api/v1" };
const MAINNET_PHRASE = "yes-i-authorize-mainnet";

interface Market { id: string; symbol: string; price: string; order_rules?: { tick_size?: string; lot_size?: string; min_order_value?: string }; fees?: { maker_rates?: string[] }; trading_mode?: { effective_mode?: string } }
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

export async function runRealMM(raw: NodeJS.ProcessEnv = process.env, log: (m: string) => void = (m) => console.log(`${new Date().toISOString()} ${m}`)) {
  const env = Env.parse(raw);
  if (!raw.REAL_PRIVATE_KEY && !(raw.REAL_KEYSTORE && raw.REAL_KEY_ALIAS)) throw new Error("no key: set REAL_PRIVATE_KEY or REAL_KEYSTORE + REAL_KEY_ALIAS in this process's env (never in chat or git)");
  if (env.REAL_NETWORK === "mainnet" && env.REAL_ALLOW_MAINNET !== MAINNET_PHRASE) throw new Error("mainnet refused: needs Jay's explicit go (REAL_ALLOW_MAINNET phrase)");
  const live = env.REAL_MM_LIVE === "true";
  const base = INDEXER[env.REAL_NETWORK];
  const account = env.REAL_ACCOUNT_ID.toLowerCase();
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

  const bin = env.REAL_EXEC_BIN ?? join(process.cwd(), "..", "..", "tools", "real-exec", "target", "release", process.platform === "win32" ? "real-exec.exe" : "real-exec");
  const exec = new RealExec(bin, { ...raw, REAL_ALLOWED_MARKETS: markets.map((m) => m.id).join(","), REAL_MAX_ORDER_USD: String(env.REAL_MAX_ORDER_USD) });
  const acct = (await getJson<{ data: IdxAccount }>(`${base}/accounts/${account}`)).data;
  if (!acct.can_trade) {
    if (live) throw new Error(`REAL says account ${account.slice(0, 10)}… cannot trade right now`);
    log(`warning: REAL says account ${account.slice(0, 10)}… cannot trade right now (dry run continues)`);
  }
  const boot = await exec.start();
  const health = await exec.call("health");
  if (!health.ok) throw new Error(`real-exec health: ${health.error}`);
  log(`REAL ${env.REAL_NETWORK} ${live ? "LIVE" : "DRY RUN (REAL_MM_LIVE=false: nothing is sent)"} | signer ${String(boot.address).slice(0, 10)}… account ${account.slice(0, 10)}… chain ${health.chainId} | ${markets.map((m) => m.symbol).join(", ")} | $${env.REAL_MM_ORDER_USD}/order, max pos $${env.REAL_MM_MAX_POS_USD}, daily loss cap $${env.REAL_MM_DAILY_LOSS_USD}`);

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
  let stopping = false;
  const stop = async (why: string) => {
    if (stopping) return;
    stopping = true;
    log(`stopping: ${why}`);
    await cancelAll(`stop: ${why}`);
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

      for (const m of markets) {
        if ((m.trading_mode?.effective_mode ?? "ContinuousTrading") !== "ContinuousTrading") continue;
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
