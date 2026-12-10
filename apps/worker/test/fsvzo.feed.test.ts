import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CONFIG } from "../src/config.js";
import { FsvzoFeed, toSignal } from "../src/fsvo/codeSignals.js";
import { fsvzo } from "../src/fsvo/fsvzo.js";
import { SignalBook } from "../src/fsvo/signals.js";

const FIX = JSON.parse(readFileSync(new URL("./fixtures/fsvzo_parity.json", import.meta.url), "utf8"));
const base = FIX.btc_1h.candles as { open: number; high: number; low: number; close: number; volume: number }[];
const saved = { ...CONFIG.fsvo, symbols: [...CONFIG.fsvo.symbols] };
afterEach(() => Object.assign(CONFIG.fsvo, saved));

const HOUR = 3_600_000;
const NOW = 1_800_000_000_000 + 30 * 60_000; // half way through an hour
/** Fixture candles stamped so the last one is still forming at NOW. */
const stamped = () => base.map((c, i) => {
  const t = Math.floor(NOW / HOUR) * HOUR - (base.length - 1 - i) * HOUR;
  return { ...c, t, closeTs: t + HOUR - 1 };
});

describe("built-in FSVZO feed", () => {
  it("maps rows to signals with the dot and line colour rules", () => {
    const row = (state: string, rising: boolean) => ({ fsvzo: 50, rising, noiseRatio: 1, gated: false, state } as never);
    expect(toSignal(row("overbought", true), "dot")).toBe("short"); // dot: overbought counts as red
    expect(toSignal(row("overbought", true), "line")).toBe("long"); // line: still rising
    expect(toSignal(row("neutral", true), "dot")).toBe("flat");
    expect(toSignal(row("oversold", false), "dot")).toBe("long");
    expect(toSignal(undefined, "dot")).toBe("flat");
  });

  it("uses only closed candles and refetches once per new close", async () => {
    Object.assign(CONFIG.fsvo, { symbols: ["BTC"], source: "code", colour: "dot", timeframes: ["1h"] });
    const fetchCandles = vi.fn(async () => stamped());
    const book = new SignalBook();
    const feed = new FsvzoFeed(book, fetchCandles);
    expect(await feed.refresh(NOW)).toBe(1);
    const closed = stamped().slice(0, -1);
    const expectRow = fsvzo(closed).at(-1)!;
    const s = book.get("BTC", "1h", NOW)!;
    expect(s.value).toBeCloseTo(expectRow.fsvzo, 10);
    expect(s.state).toBe(expectRow.state);
    expect(s.source).toBe("FSVZO-code");
    expect(s.signal).toBe(toSignal(expectRow, "dot"));
    expect(await feed.refresh(NOW + 60_000)).toBe(0); // same hour: no refetch
    expect(fetchCandles).toHaveBeenCalledTimes(1);
    expect(await feed.refresh(NOW + HOUR)).toBe(1); // next close
  });

  it("does nothing while the source is webhook", async () => {
    Object.assign(CONFIG.fsvo, { symbols: ["BTC"], source: "webhook", timeframes: ["1h"] });
    const fetchCandles = vi.fn(async () => stamped());
    expect(await new FsvzoFeed(new SignalBook(), fetchCandles).refresh(NOW)).toBe(0);
    expect(fetchCandles).not.toHaveBeenCalled();
  });
});
