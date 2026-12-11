/**
 * Shared HTTP for every venue adapter. Per-host throttle (some venues 429 when the desk asks for 30 books at once):
 * at most `concurrency` requests in flight per host, at least `spacingMs` between starts, and on HTTP 429 the host
 * cools down (Retry-After, else exponential) and the request is retried up to twice.
 */
interface HostLimit { concurrency: number; spacingMs: number }
const DEFAULT_LIMIT: HostLimit = { concurrency: 6, spacingMs: 0 };
/** Hosts that rate-limit hard (429s on the PC paper run, 2026-12-11). */
const HOST_LIMITS: Record<string, HostLimit> = {
  "api.pacifica.fi": { concurrency: 2, spacingMs: 250 },
  "perp-api.phoenix.trade": { concurrency: 2, spacingMs: 300 },
};

interface HostState { inFlight: number; nextStart: number; coolUntil: number; strikes: number; queue: (() => void)[] }
const hosts = new Map<string, HostState>();
const state = (h: string) => hosts.get(h) ?? hosts.set(h, { inFlight: 0, nextStart: 0, coolUntil: 0, strikes: 0, queue: [] }).get(h)!;
const limitOf = (h: string) => HOST_LIMITS[h] ?? DEFAULT_LIMIT;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function acquire(host: string) {
  const s = state(host), lim = limitOf(host);
  while (s.inFlight >= lim.concurrency) await new Promise<void>((r) => s.queue.push(r));
  s.inFlight++;
  const start = Math.max(Date.now(), s.nextStart, s.coolUntil);
  s.nextStart = start + lim.spacingMs;
  if (start > Date.now()) await sleep(start - Date.now());
}
function release(host: string) {
  const s = state(host);
  s.inFlight--;
  s.queue.shift()?.();
}

export class HttpError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function getJson<T>(url: string, init?: RequestInit, timeoutMs = 8000): Promise<T> {
  const host = new URL(url).host;
  for (let attempt = 0; ; attempt++) {
    await acquire(host);
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: ctrl.signal });
      if (res.status === 429) {
        const s = state(host);
        s.strikes = Math.min(s.strikes + 1, 6);
        const ra = Number(res.headers.get("retry-after"));
        s.coolUntil = Date.now() + (ra > 0 ? ra * 1000 : 500 * 2 ** s.strikes);
        if (attempt < 2) continue;
      } else if (res.ok) state(host).strikes = 0;
      if (!res.ok) throw new HttpError(`${init?.method ?? "GET"} ${url} -> HTTP ${res.status}`, res.status);
      return (await res.json()) as T;
    } finally {
      clearTimeout(t);
      release(host);
    }
  }
}

export const postJson = <T>(url: string, body: unknown) =>
  getJson<T>(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const n = (v: unknown): number => (v === null || v === undefined || v === "" ? NaN : Number(v));
