"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export const POLL_MS = 5000;

export interface Poll<T> {
  data: T | undefined;
  error: string | undefined;
  source: "demo" | "live" | undefined;
  updatedAt: number | undefined;
  loading: boolean;
  refresh: () => Promise<void>;
}

async function readError(res: Response) {
  try {
    const j = (await res.json()) as { error?: unknown };
    return typeof j.error === "string" ? j.error : `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

/** Polls a dashboard proxy path. Pauses while the tab is hidden and refreshes as soon as it's visible again. */
export function usePoll<T>(path: string, intervalMs = POLL_MS): Poll<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [source, setSource] = useState<"demo" | "live">();
  const [updatedAt, setUpdatedAt] = useState<number>();
  const [loading, setLoading] = useState(true);
  const inflight = useRef(false);

  const refresh = useCallback(async () => {
    if (inflight.current) return;
    inflight.current = true;
    try {
      const res = await fetch(`/api/desk/${path}`, { cache: "no-store" });
      const src = res.headers.get("x-desk-source");
      if (src === "demo" || src === "live") setSource(src);
      if (!res.ok) throw new Error(await readError(res));
      setData((await res.json()) as T);
      setError(undefined);
      setUpdatedAt(Date.now());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      inflight.current = false;
      setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    void refresh();
    if (!intervalMs) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, intervalMs);
    const onVis = () => document.visibilityState === "visible" && void refresh();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [refresh, intervalMs]);

  return { data, error, source, updatedAt, loading, refresh };
}

/** POST through the proxy with a fresh idempotency key. Returns parsed JSON or throws with the server's message. */
export async function postDesk<T>(path: string, body: unknown, idempotencyKey = crypto.randomUUID()): Promise<T> {
  const res = await fetch(`/api/desk/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await readError(res));
  return (await res.json()) as T;
}

/** Re-renders every second so "updated 3s ago" stays honest between polls. */
export function useNow(everyMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}
