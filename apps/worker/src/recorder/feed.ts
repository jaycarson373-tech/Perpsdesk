import type { FeedStats, Tick } from "./types.js";

export type Emit = (t: Tick) => void;

/**
 * Websocket feed with reconnect + backoff, keepalive pings, a stale-connection watchdog,
 * and explicit "gap" ticks so backtests know where the recorder was blind.
 */
export abstract class Feed {
  abstract venue: string;
  stats: FeedStats = { msgs: 0, ticks: 0, reconnects: 0, gapMs: 0, lastMsg: 0, connected: false };
  private ws?: WebSocket;
  private ping?: NodeJS.Timeout;
  private watchdog?: NodeJS.Timeout;
  private backoff = 1000;
  private downSince = 0;
  private stopped = false;

  constructor(protected symbols: string[], private emitRaw: Emit, protected pingMs = 20_000, private staleMs = 45_000) {}

  protected abstract url(): string;
  protected abstract subscribeMessages(): unknown[];
  protected abstract pingMessage(): unknown | null;
  protected abstract onMessage(msg: any, recvTs: number): void;
  /** Called after reconnect — clear any incremental state (e.g. delta books). */
  protected reset(): void {}
  /** Optional async setup before first connect (e.g. symbol -> market id). */
  async prepare(): Promise<void> {}

  protected emit(t: Tick) { this.stats.ticks++; this.emitRaw(t); }

  start() { this.connect(); }

  stop() {
    this.stopped = true;
    clearInterval(this.ping); clearInterval(this.watchdog);
    this.ws?.close();
  }

  private connect() {
    if (this.stopped) return;
    const ws = new WebSocket(this.url());
    this.ws = ws;
    ws.onopen = () => {
      this.stats.connected = true;
      this.backoff = 1000;
      this.reset();
      for (const m of this.subscribeMessages()) ws.send(JSON.stringify(m));
      if (this.downSince) {
        const now = Date.now();
        for (const s of this.symbols) this.emitRaw({ k: "gap", t: now, v: this.venue, s, from: this.downSince, to: now, reason: "disconnected" });
        this.stats.gapMs += now - this.downSince;
        this.downSince = 0;
      }
      const pm = this.pingMessage();
      clearInterval(this.ping);
      if (pm) this.ping = setInterval(() => ws.readyState === ws.OPEN && ws.send(JSON.stringify(pm)), this.pingMs);
      clearInterval(this.watchdog);
      this.stats.lastMsg = Date.now();
      this.watchdog = setInterval(() => {
        if (Date.now() - this.stats.lastMsg > this.staleMs) { console.warn(`[${this.venue}] stale ${this.staleMs}ms, reconnecting`); ws.close(); }
      }, 5000);
    };
    ws.onmessage = (ev) => {
      const now = Date.now();
      this.stats.msgs++;
      this.stats.lastMsg = now;
      try { this.onMessage(JSON.parse(String(ev.data)), now); } catch (e) { console.error(`[${this.venue}] parse error`, e); }
    };
    ws.onerror = () => { /* onclose handles it */ };
    ws.onclose = () => {
      this.stats.connected = false;
      clearInterval(this.ping); clearInterval(this.watchdog);
      if (this.stopped) return;
      if (!this.downSince) this.downSince = Date.now();
      this.stats.reconnects++;
      const wait = this.backoff + Math.random() * 500;
      this.backoff = Math.min(this.backoff * 2, 30_000);
      setTimeout(() => this.connect(), wait);
    };
  }
}

export const lv = (px: unknown, sz: unknown): [number, number] => [Number(px), Number(sz)];
