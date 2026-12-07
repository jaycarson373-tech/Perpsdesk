import { CONFIG } from "../config.js";
import type { SignalBook } from "./signals.js";

/** MOCK mode only: emits random FSVO-style alerts so FSVO accounts trade without TradingView. */
export function startMockSignals(book: SignalBook, getSymbols: () => string[], everyMs = 4000) {
  return setInterval(() => {
    const symbols = getSymbols();
    const symbol = symbols[Math.floor(Math.random() * symbols.length)];
    const timeframe = CONFIG.fsvo.timeframes[Math.floor(Math.random() * CONFIG.fsvo.timeframes.length)];
    const r = Math.random();
    book.ingest({ secret: "", symbol, timeframe, signal: r < 0.45 ? "long" : r < 0.9 ? "short" : "flat", indicator: "FSVO-mock" });
  }, everyMs);
}
