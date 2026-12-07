/**
 * Rolling per-venue funding samples, so we rank on what a spread has actually PAID
 * over 24h / 7d instead of a single snapshot (snapshots spike and mean-revert).
 */
export const toHourly = (rawRate: number, intervalHours: number) => rawRate / (intervalHours || 1);

interface Sample { ts: number; hourly: number }

export class FundingHistory {
  private s = new Map<string, Sample[]>();
  constructor(private maxAgeMs = 8 * 24 * 3_600_000) {}

  private key = (venue: string, symbol: string) => `${venue}:${symbol}`;

  record(venue: string, symbol: string, hourly: number, ts = Date.now()) {
    if (!Number.isFinite(hourly)) return;
    const k = this.key(venue, symbol);
    const arr = this.s.get(k) ?? this.s.set(k, []).get(k)!;
    const last = arr[arr.length - 1];
    if (last && ts - last.ts < 60_000) { last.hourly = hourly; return; } // one sample per minute max
    arr.push({ ts, hourly });
    while (arr.length && ts - arr[0].ts > this.maxAgeMs) arr.shift();
  }

  /** Time-weighted average hourly rate over the window, plus how much of the window we actually observed (0..1). */
  avg(venue: string, symbol: string, windowMs: number, now = Date.now()): { hourly: number; coverage: number } | null {
    const arr = this.s.get(this.key(venue, symbol));
    if (!arr?.length) return null;
    const from = now - windowMs;
    let w = 0, acc = 0;
    for (let i = 0; i < arr.length; i++) {
      const start = Math.max(arr[i].ts, from);
      const end = i + 1 < arr.length ? arr[i + 1].ts : now;
      if (end <= from || end <= start) continue;
      acc += arr[i].hourly * (end - start);
      w += end - start;
    }
    return w ? { hourly: acc / w, coverage: Math.min(1, w / windowMs) } : null;
  }

  /** Seed from a venue's funding history endpoint (e.g. Hyperliquid fundingHistory) on boot. */
  seed(venue: string, symbol: string, rows: { ts: number; hourly: number }[], now = Date.now()) {
    const k = this.key(venue, symbol);
    const merged = [...(this.s.get(k) ?? []), ...rows.filter((r) => Number.isFinite(r.hourly) && Number.isFinite(r.ts))].sort((a, b) => a.ts - b.ts);
    const out: Sample[] = [];
    for (const r of merged) {
      if (now - r.ts > this.maxAgeMs) continue;
      const last = out[out.length - 1];
      if (last && r.ts - last.ts < 60_000) { last.hourly = r.hourly; continue; } // one sample per minute
      out.push({ ts: r.ts, hourly: r.hourly });
    }
    this.s.set(k, out);
  }

  toJSON() { return Object.fromEntries(this.s); }
  static fromJSON(o: Record<string, Sample[]>) { const h = new FundingHistory(); for (const [k, v] of Object.entries(o ?? {})) h.s.set(k, v); return h; }
}
