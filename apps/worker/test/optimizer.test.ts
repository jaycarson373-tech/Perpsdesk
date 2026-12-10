import { describe, expect, it } from "vitest";
import { optimisationScore, plan, scores, type AccountPerf } from "../src/optimizer/optimizer.js";

const acct = (id: string, strategy: string, netUsd: number, extra: Partial<AccountPerf> = {}): AccountPerf => ({
  id, venue: "pacifica", strategy, active: true, capitalUsd: 100, volumeUsd: 1000, points: null, netUsd,
  variant: { sizeUsd: 50, leverage: 3, orderStyle: "market" }, ...extra,
});
const OPTS = { pointValueUsd: 0, maxNotionalPerAccountUsd: 500, maxLeverage: 5, day: "2026-12-14" };

describe("optimiser", () => {
  it("scales up the top quarter and re-seeds the bottom quarter from the best same-strategy account", () => {
    const perf = [
      acct("a", "fsvo", 20, { variant: { sizeUsd: 50, leverage: 2, timeframe: "15m", orderStyle: "limit" } }),
      acct("b", "fsvo", 5), acct("c", "market_making", 3), acct("d", "fsvo", -1),
      acct("e", "market_making", -2), acct("f", "fsvo", -8, { variant: { sizeUsd: 50, leverage: 3, timeframe: "1m", orderStyle: "market" } }),
      acct("g", "funding_arb", 1), acct("h", "funding_arb", 0.5),
    ];
    const p = plan(perf, OPTS);
    const up = p.find((x) => x.action === "scale_up")!;
    expect(up.accountId).toBe("a");
    expect(up.set.sizeUsd).toBeCloseTo(62.5, 6);
    const re = p.filter((x) => x.action === "reseed");
    expect(re.map((x) => x.accountId).sort()).toEqual(["e", "f"]);
    const f = re.find((x) => x.accountId === "f")!;
    expect(f.from).toBe("a");
    expect(f.set.timeframe).toBe("15m");
    expect(f.set.orderStyle).toBe("limit");
    expect(f.set.leverage!).toBeGreaterThanOrEqual(1.6);
    expect(f.set.leverage!).toBeLessThanOrEqual(2.4);
    expect(f.before.timeframe).toBe("1m");
    expect(re.find((x) => x.accountId === "e")!.from).toBe("c");
    // deterministic for the same day
    expect(plan(perf, OPTS).find((x) => x.accountId === "f")!.set).toEqual(f.set);
  });

  it("respects the risk caps and skips accounts with no trades", () => {
    const perf = [acct("a", "fsvo", 50, { variant: { sizeUsd: 160, leverage: 3, orderStyle: "market" } }),
      acct("b", "fsvo", 1), acct("c", "fsvo", 1), acct("d", "fsvo", -1), acct("z", "fsvo", -100, { volumeUsd: 0 })];
    const p = plan(perf, OPTS);
    expect(p.find((x) => x.accountId === "a")!.set.sizeUsd).toBeCloseTo(500 / 3, 2); // capped at max notional / leverage
    expect(p.some((x) => x.accountId === "z")).toBe(false);
  });

  it("needs at least 4 traded accounts", () => {
    expect(plan([acct("a", "fsvo", 5), acct("b", "fsvo", -5), acct("c", "fsvo", 1)], OPTS)).toEqual([]);
  });

  it("scores PnL plus points, and rewards cost per point <= 0", () => {
    expect(optimisationScore(acct("x", "fsvo", 0), 0)).toBe(50);
    expect(optimisationScore(acct("x", "fsvo", 5), 0)).toBeGreaterThan(80);
    expect(optimisationScore(acct("x", "fsvo", -5), 0)).toBeLessThan(20);
    expect(optimisationScore(acct("x", "fsvo", 1, { points: 10 }), 0)).toBeGreaterThan(optimisationScore(acct("x", "fsvo", 1), 0));
    const s = scores([acct("p", "fsvo", -2, { points: 100 }), acct("q", "fsvo", 1)], 0.1);
    expect(s[0].accountId).toBe("p"); // -2 + 100 * 0.1 = 8 beats 1
    expect(s[0].costPerPoint).toBeCloseTo(0.02, 10);
  });
});
