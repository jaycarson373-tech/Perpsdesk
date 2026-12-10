/**
 * Per-key cache for venues that only serve a stat one market at a time (Aster open interest, GRVT tickers, edgeX
 * stock market status). Each refresh() fetches a bounded batch: never-fetched keys first (in the order given, so put
 * the liquid ones first), then the stalest ones older than ttlMs. A failed fetch keeps the previous value.
 */
export class RollingCache<V> {
  private m = new Map<string, { v: V; at: number }>();
  constructor(
    private fetchOne: (key: string) => Promise<V>,
    private opts: { perCall: number; concurrency: number; ttlMs: number },
  ) {}

  get(key: string): V | undefined { return this.m.get(key)?.v; }
  get size() { return this.m.size; }

  async refresh(keys: string[], perCall = this.opts.perCall, now = Date.now()): Promise<void> {
    const fresh = keys.filter((k) => !this.m.has(k));
    const stale = keys.filter((k) => this.m.has(k) && now - this.m.get(k)!.at >= this.opts.ttlMs)
      .sort((a, b) => this.m.get(a)!.at - this.m.get(b)!.at);
    const todo = [...fresh, ...stale].slice(0, perCall);
    let i = 0;
    const worker = async () => {
      while (i < todo.length) {
        const k = todo[i++];
        try { this.m.set(k, { v: await this.fetchOne(k), at: Date.now() }); } catch { /* keep the old value */ }
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.opts.concurrency, todo.length) }, worker));
  }
}
