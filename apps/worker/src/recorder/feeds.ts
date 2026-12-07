import { getJson } from "../venues/http.js";
import { Feed, lv } from "./feed.js";

/* ---------------- Hyperliquid ----------------
 * wss://api.hyperliquid.xyz/ws
 * l2Book: {"channel":"l2Book","data":{"coin","time","levels":[[{px,sz,n}..bids],[..asks]]}} — full snapshot each update
 * bbo:    {"channel":"bbo","data":{"coin","time","bbo":[bid|null, ask|null]}}
 * trades: {"channel":"trades","data":[{coin,side:"B"|"A",px,sz,time,tid}]}   side B = buyer aggressor
 */
export class HyperliquidFeed extends Feed {
  venue = "hyperliquid";
  protected url() { return "wss://api.hyperliquid.xyz/ws"; }
  protected subscribeMessages() {
    return this.symbols.flatMap((coin) => ["l2Book", "bbo", "trades"].map((type) => ({ method: "subscribe", subscription: { type, coin } })));
  }
  protected pingMessage() { return { method: "ping" }; }
  protected onMessage(m: any, t: number) {
    const d = m.data;
    if (m.channel === "l2Book") {
      this.emit({ k: "book", t, et: d.time, v: this.venue, s: d.coin, b: d.levels[0].map((l: any) => lv(l.px, l.sz)), a: d.levels[1].map((l: any) => lv(l.px, l.sz)) });
    } else if (m.channel === "bbo") {
      const [bid, ask] = d.bbo;
      this.emit({ k: "bbo", t, et: d.time, v: this.venue, s: d.coin, b: bid ? [lv(bid.px, bid.sz)] : [], a: ask ? [lv(ask.px, ask.sz)] : [] });
    } else if (m.channel === "trades") {
      for (const x of d) this.emit({ k: "trade", t, et: x.time, v: this.venue, s: x.coin, px: Number(x.px), sz: Number(x.sz), side: x.side === "B" ? "buy" : "sell" });
    }
  }
}

/* ---------------- Pacifica ----------------
 * VERIFIED live 2026-12-07.
 * wss://ws.pacifica.fi/ws
 * subscribe: {"method":"subscribe","params":{"source":"book","symbol":"BTC","agg_level":1}} / {"source":"trades","symbol":"BTC"}
 * book msg:  {"channel":"book","data":{"s","l":[[{p,a,n}..bids],[..asks]],"t","li"}}  full top-10 snapshot each update
 * trades:    {"channel":"trades","data":[{h,s,p,a,d:"open_long"|"close_long"|"open_short"|"close_short",tc,t,li}]}  d = taker action
 * ping {"method":"ping"} -> {"channel":"pong"}
 */
export class PacificaFeed extends Feed {
  venue = "pacifica";
  protected url() { return process.env.PACIFICA_WS ?? "wss://ws.pacifica.fi/ws"; }
  protected subscribeMessages() {
    return this.symbols.flatMap((symbol) => [
      { method: "subscribe", params: { source: "book", symbol, agg_level: 1 } },
      { method: "subscribe", params: { source: "trades", symbol } },
    ]);
  }
  protected pingMessage() { return { method: "ping" }; }
  protected onMessage(m: any, t: number) {
    const d = m.data;
    if (!d) return;
    if (m.channel === "book") {
      this.emit({ k: "book", t, et: d.t, v: this.venue, s: d.s, b: d.l[0].map((l: any) => lv(l.p, l.a)), a: d.l[1].map((l: any) => lv(l.p, l.a)) });
    } else if (m.channel === "trades") {
      for (const x of Array.isArray(d) ? d : [d]) {
        // Verified live: d = taker action. Buyer-aggressor = open_long | close_short; seller = open_short | close_long.
        const act = String(x.d ?? x.side ?? "").toLowerCase();
        const buy = act === "open_long" || act === "close_short" || act === "bid" || act === "buy";
        this.emit({ k: "trade", t, et: x.t, v: this.venue, s: x.s, px: Number(x.p), sz: Number(x.a), side: buy ? "buy" : "sell" });
      }
    }
  }
}

/* ---------------- Lighter ----------------
 * wss://mainnet.zklighter.elliot.ai/stream
 * subscribe {"type":"subscribe","channel":"order_book/{id}"} and "trade/{id}"
 * First order_book message is a snapshot, then deltas; a level with size 0 is removed.
 * Trade side VERIFIED live via /recentTrades: is_maker_ask=false => resting bid was hit => taker SOLD.
 * Must send something every 2 minutes ({"type":"ping"}).
 */
export class LighterFeed extends Feed {
  venue = "lighter";
  private ids = new Map<string, number>(); // symbol -> market id
  private syms = new Map<number, string>();
  private books = new Map<number, { b: Map<number, number>; a: Map<number, number> }>();
  constructor(symbols: string[], emit: any) { super(symbols, emit, 60_000, 150_000); }

  async prepare() {
    const base = process.env.LIGHTER_API ?? "https://mainnet.zklighter.elliot.ai/api/v1";
    const r = await getJson<{ order_book_details: { market_id: number; symbol: string }[] }>(`${base}/orderBookDetails`);
    for (const d of r.order_book_details) if (this.symbols.includes(d.symbol)) { this.ids.set(d.symbol, d.market_id); this.syms.set(d.market_id, d.symbol); }
    const missing = this.symbols.filter((s) => !this.ids.has(s));
    if (missing.length) console.warn(`[lighter] unknown symbols: ${missing.join(",")}`);
  }
  protected url() { return process.env.LIGHTER_WS ?? "wss://mainnet.zklighter.elliot.ai/stream"; }
  protected subscribeMessages() {
    return [...this.ids.values()].flatMap((id) => [{ type: "subscribe", channel: `order_book/${id}` }, { type: "subscribe", channel: `trade/${id}` }]);
  }
  protected pingMessage() { return { type: "ping" }; }
  protected reset() { this.books.clear(); }
  protected onMessage(m: any, t: number) {
    const id = Number(String(m.channel ?? "").split(":")[1]);
    const s = this.syms.get(id);
    if (!s) return;
    if (m.type === "subscribed/order_book" || m.type === "update/order_book") {
      if (m.type === "subscribed/order_book") this.books.delete(id); // fresh snapshot
      const bk = this.books.get(id) ?? this.books.set(id, { b: new Map(), a: new Map() }).get(id)!;
      for (const x of m.order_book?.bids ?? []) { const [p, z] = lv(x.price, x.size); z ? bk.b.set(p, z) : bk.b.delete(p); }
      for (const x of m.order_book?.asks ?? []) { const [p, z] = lv(x.price, x.size); z ? bk.a.set(p, z) : bk.a.delete(p); }
      const b = [...bk.b].sort((x, y) => y[0] - x[0]).slice(0, 20);
      const a = [...bk.a].sort((x, y) => x[0] - y[0]).slice(0, 20);
      if (b[0] && a[0] && b[0][0] >= a[0][0]) { this.books.delete(id); return; } // crossed => our delta state is wrong; wait for resync
      this.emit({ k: "book", t, v: this.venue, s, b, a });
    } else if (m.type === "subscribed/trade" || m.type === "update/trade") {
      for (const x of m.trades ?? [])
        this.emit({ k: "trade", t, et: Number(x.timestamp), v: this.venue, s, px: Number(x.price), sz: Number(x.size), side: x.is_maker_ask === true ? "buy" : x.is_maker_ask === false ? "sell" : x.side === "buy" ? "buy" : "sell" });
    }
  }
}

export const FEEDS = { hyperliquid: HyperliquidFeed, pacifica: PacificaFeed, lighter: LighterFeed } as const;
