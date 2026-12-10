import type { MarketSnapshot, OrderBook, VenueAdapter } from "../types.js";
import { getJson, n } from "./http.js";
import { normalizeSymbol } from "./symbols.js";

/**
 * TxFlow (txflow.com, own L1, USDC bridged from Arbitrum). Hyperliquid-like API but NOT identical. Verified live 2026-12-10.
 *   mainnet https://rpc.txflow.com   testnet https://rpc.txflow-testnet.xyz   (POST /info, wss /ws)
 *   Every request needs header x-api-version: 2026-08-16; replies are {success, code, data}.
 * - POST /info {type:"perpMeta"} -> data.universe[]: index (numeric id, the key everywhere), baseCurrency, priceTick,
 *   basePrecision, maxLeverage, haltTrading, delisted.
 * - Bulk stats: the HL-style metaAndAssetCtxs / allMids / fundingHistory reads are 403. The WS channel allAssetCtxs
 *   streams every market: {coin:"<index>", ctx:{funding, markPx, oraclePx, midPx, openInterest(BASE), nextFundingTime}}.
 *   We keep one socket open (ping every 10s or it drops at ~16s) and cache the latest ctx per market.
 * - funding is PERCENT per 1h settlement (0.00125 = 0.00125%/h); positive = longs pay shorts.
 * - POST /info {type:"l2Book", coin:"1"} -> data.levels [bids, asks] of {px, sz(BASE), n}, 20 per side.
 * No public per-market funding history. Fees VIP0: maker 1.5 bps, taker 4.5 bps. Trading = agent key (trade-only); not wired.
 */
export type TxflowEnv = "mainnet" | "testnet";
const HOSTS: Record<TxflowEnv, string> = {
  mainnet: process.env.TXFLOW_API_MAINNET ?? "https://rpc.txflow.com",
  testnet: process.env.TXFLOW_API_TESTNET ?? "https://rpc.txflow-testnet.xyz",
};
const HEADERS = { "Content-Type": "application/json", "x-api-version": "2026-08-16" };

interface TxMeta { index: number; baseCurrency: string; priceTick?: string; basePrecision?: string; maxLeverage?: number; haltTrading?: boolean; delisted?: boolean }
export interface TxCtx { funding?: string; markPx?: string; oraclePx?: string; midPx?: string; openInterest?: string; nextFundingTime?: number }
interface Envelope<T> { success: boolean; code: number; message?: string; data: T }

export function txflowSnapshot(meta: TxMeta, ctx: TxCtx, venue: string, now: number): MarketSnapshot | undefined {
  const { symbol, scale } = normalizeSymbol(meta.baseCurrency);
  const rawMark = n(ctx.markPx);
  if (!(rawMark > 0)) return undefined;
  const mark = rawMark / scale;
  const mid = n(ctx.midPx) / scale;
  const oi = n(ctx.openInterest);
  return {
    venue,
    symbol,
    markPx: mark,
    midPx: mid > 0 ? mid : mark,
    fundingHourly: Number.isFinite(n(ctx.funding)) ? n(ctx.funding) / 100 : 0,
    fundingIntervalHours: 1,
    nextFundingTs: ctx.nextFundingTime || undefined,
    marketOpen: !meta.haltTrading && !meta.delisted,
    openInterestUsd: Number.isFinite(oi) ? oi * rawMark : undefined,
    ts: now,
  };
}

export function createTxflow(env: TxflowEnv = (process.env.TXFLOW_ENV as TxflowEnv) || "mainnet", id = "txflow"): VenueAdapter & {
  marketInfo(symbol: string): { tick: number; lot: number; maxLeverage: number } | undefined;
  close(): void;
} {
  const host = HOSTS[env];
  const info = async <T>(body: unknown): Promise<T> => {
    const r = await getJson<Envelope<T>>(`${host}/info`, { method: "POST", headers: HEADERS, body: JSON.stringify(body) });
    if (!r.success) throw new Error(`txflow: ${r.code} ${r.message ?? ""}`);
    return r.data;
  };
  const meta = new Map<number, TxMeta>();
  const bySym = new Map<string, TxMeta>();
  let metaAt = 0;
  const ctxs = new Map<number, TxCtx>();
  let ws: WebSocket | undefined;
  let ping: ReturnType<typeof setInterval> | undefined;
  let firstFrame: Promise<void> | undefined;
  let closed = false;

  const loadMeta = async () => {
    if (meta.size && Date.now() - metaAt < 300_000) return;
    const d = await info<{ universe: TxMeta[] }>({ type: "perpMeta", includeDelisted: false });
    meta.clear(); bySym.clear();
    for (const m of d.universe ?? []) {
      meta.set(m.index, m);
      const sym = normalizeSymbol(m.baseCurrency).symbol;
      if (!bySym.has(sym) || bySym.get(sym)!.delisted) bySym.set(sym, m);
    }
    metaAt = Date.now();
  };

  const connect = () => {
    if (ws || closed) return;
    const url = host.replace(/^http/, "ws") + "/ws";
    let resolve!: () => void;
    firstFrame = new Promise<void>((r) => (resolve = r));
    const sock = new WebSocket(url);
    ws = sock;
    sock.onopen = () => {
      sock.send(JSON.stringify({ method: "subscribe", type: "allAssetCtxs", subscription: { type: "allAssetCtxs" } }));
      ping = setInterval(() => { try { sock.send(JSON.stringify({ method: "ping" })); } catch { /* reconnect below */ } }, 10_000);
    };
    sock.onmessage = (e) => {
      try {
        const d = JSON.parse(String(e.data)) as { channel?: string; data?: { ctxs?: { coin: string; ctx: TxCtx }[] } };
        if (d.channel !== "allAssetCtxs" || !d.data?.ctxs) return;
        for (const c of d.data.ctxs) ctxs.set(Number(c.coin), { ...ctxs.get(Number(c.coin)), ...c.ctx });
        resolve();
      } catch { /* ignore malformed frame */ }
    };
    const drop = () => {
      if (ping) clearInterval(ping);
      ping = undefined;
      if (ws === sock) ws = undefined;
      if (!closed) setTimeout(connect, 3000).unref?.();
    };
    sock.onclose = drop;
    sock.onerror = () => { try { sock.close(); } catch { /* already closed */ } };
  };

  return {
    id,
    async fetchMarkets() {
      await loadMeta();
      connect();
      if (!ctxs.size && firstFrame) {
        await Promise.race([firstFrame, new Promise((r) => setTimeout(r, 8000))]);
      }
      if (!ctxs.size) throw new Error("txflow: no allAssetCtxs frame yet");
      const now = Date.now();
      const out: MarketSnapshot[] = [];
      for (const m of bySym.values()) {
        const c = ctxs.get(m.index);
        const s = c && txflowSnapshot(m, c, id, now);
        if (s) out.push(s);
      }
      return out;
    },
    async fetchBook(symbol) {
      await loadMeta();
      const m = bySym.get(symbol);
      if (!m) throw new Error(`txflow: unknown symbol ${symbol}`);
      const d = await info<{ levels: { px: string; sz: string }[][] }>({ type: "l2Book", coin: String(m.index) });
      const k = normalizeSymbol(m.baseCurrency).scale;
      const lv = (xs: { px: string; sz: string }[] = []) =>
        xs.map((l): [number, number] => [n(l.px) / k, n(l.sz) * k]).filter(([p, s]) => p > 0 && s > 0);
      return { venue: id, symbol, bids: lv(d.levels?.[0]), asks: lv(d.levels?.[1]), ts: Date.now() } satisfies OrderBook;
    },
    marketInfo(symbol) {
      const m = bySym.get(symbol);
      if (!m) return undefined;
      const k = normalizeSymbol(m.baseCurrency).scale;
      return { tick: n(m.priceTick) / k, lot: n(m.basePrecision) * k, maxLeverage: n(m.maxLeverage) };
    },
    close() {
      closed = true;
      if (ping) clearInterval(ping);
      try { ws?.close(); } catch { /* ignore */ }
      ws = undefined;
    },
  };
}

export const txflow = createTxflow();
