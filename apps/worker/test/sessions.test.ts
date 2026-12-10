import { describe, expect, it } from "vitest";
import { sessionOf, underlyingOpen } from "../src/strategies/sessions.js";
import { scanFundingArb } from "../src/strategies/fundingArb.js";

const none = new Set<string>();
// 2026-12-10 is a Thursday. New York is UTC-5 in December, Seoul UTC+9.
const at = (iso: string) => Date.parse(iso);

describe("RWA sessions", () => {
  it("crypto is always open", () => {
    expect(underlyingOpen("BTC", none, at("2026-12-12T12:00:00Z"))).toBe(true); // Saturday
  });
  it("US stocks only in NY 09:30-16:00 on weekdays, DST-aware", () => {
    expect(sessionOf("NVDA", none)).toBe("us");
    expect(underlyingOpen("NVDA", none, at("2026-12-10T15:00:00Z"))).toBe(true); // 10:00 NY
    expect(underlyingOpen("NVDA", none, at("2026-12-10T21:30:00Z"))).toBe(false); // 16:30 NY
    expect(underlyingOpen("NVDA", none, at("2026-07-09T13:45:00Z"))).toBe(true); // 09:45 EDT
    expect(underlyingOpen("CRWV", new Set(["CRWV"]), at("2026-12-12T15:00:00Z"))).toBe(false); // listed on trade.xyz, Saturday
  });
  it("Korean stocks follow KRX, commodities trade Sun 18:00 to Fri 17:00 NY", () => {
    expect(underlyingOpen("SKHYNIX", none, at("2026-12-10T01:00:00Z"))).toBe(true); // 10:00 Seoul
    expect(underlyingOpen("SKHYNIX", none, at("2026-12-10T21:45:00Z"))).toBe(false);
    expect(underlyingOpen("NATGAS", none, at("2026-12-10T21:45:00Z"))).toBe(true); // Thu 16:45 NY
    expect(underlyingOpen("NATGAS", none, at("2026-12-12T12:00:00Z"))).toBe(false); // Saturday
    expect(underlyingOpen("NATGAS", none, at("2026-12-13T23:30:00Z"))).toBe(true); // Sun 18:30 NY
  });
  it("pre-IPO marks are never treated as open", () => {
    expect(underlyingOpen("ZHIPU", none, at("2026-12-10T15:00:00Z"))).toBe(false);
  });
  it("funding arb won't open a stock pair while the underlying is shut", () => {
    const m = (venue: string, f: number) => ({ venue, symbol: "SKHYNIX", markPx: 917, midPx: 917, fundingHourly: f, fundingIntervalHours: 1, ts: 0, openInterestUsd: 5e6, volume24hUsd: 5e6 });
    const [o] = scanFundingArb([m("risex", 0.001), m("txflow", -0.001)], { now: at("2026-12-10T21:45:00Z") });
    expect(o.flags.some((f) => f.startsWith("underlying closed"))).toBe(true);
    expect(o.mode).toBeNull();
  });
  it("Ondo's crypto perps are not RWA, its stocks are", () => {
    const m = (venue: string, symbol: string, f: number, assetClass?: "crypto" | "rwa") =>
      ({ venue, symbol, markPx: 100, midPx: 100, fundingHourly: f, fundingIntervalHours: 1, ts: 0, openInterestUsd: 5e6, volume24hUsd: 5e6, assetClass });
    const sat = at("2026-12-12T12:00:00Z");
    const [btc] = scanFundingArb([m("ondo", "BTC", 0.001, "crypto"), m("risex", "BTC", -0.001)], { now: sat });
    expect(btc.flags.some((f) => f.startsWith("underlying closed"))).toBe(false);
    const [nke] = scanFundingArb([m("ondo", "NKE", 0.001, "rwa"), m("popdex", "NKE", -0.001)], { now: sat });
    expect(nke.flags.some((f) => f.startsWith("underlying closed"))).toBe(true);
  });
});
