import { describe, expect, it } from "vitest";
import { ARMS, designExperiment, runLab } from "../src/points/lab.js";
import type { PointsEntry } from "../src/points/points.js";

const row = (week: string, i: number, vol: number, maker: number, oi: number, points: number): PointsEntry => ({
  week, accountId: `a${i}`, wallet: `w${i}`, venue: "v", strategy: "s", volumeUsd: vol, makerVolumeUsd: maker,
  avgOpenInterestUsd: oi, feesUsd: vol * 1e-4, pnlUsd: 0, tradeCount: 10, activeDays: 7, points,
});

describe("points lab", () => {
  it("recovers a maker multiplier and flags the week the formula changes", () => {
    const vols = [10_000, 20_000, 15_000, 40_000, 25_000, 8_000];
    const makers = [0, 10_000, 12_000, 4_000, 20_000, 1_000];
    const ois = [100, 50, 400, 20, 300, 60];
    const rows: PointsEntry[] = [];
    // Weeks 1-2: points = 0.01 x (taker + 3 x maker). Week 3: points = 0.01 x min(volume, 250 x OI).
    for (const [w, week] of ["2026-11-23", "2026-11-30", "2026-12-07"].entries())
      vols.forEach((v, i) => rows.push(row(week, i, v, makers[i], ois[i], w < 2 ? 0.01 * (v - makers[i] + 3 * makers[i]) : 0.01 * Math.min(v, 250 * ois[i]))));
    const [lab] = runLab(rows);
    expect(lab.weeks[0].makerMultiplier).toBeCloseTo(3, 5);
    expect(lab.weeks[1].flags.filter((f) => /changed|moved/.test(f))).toHaveLength(0);
    expect(lab.weeks[2].best?.id).toBe("volumeCapOi");
    expect(lab.weeks[2].flags.some((f) => /formula probably changed|best fit moved/.test(f))).toBe(true);
    expect(lab.verdict).toMatch(/CHANGED/);
  });

  it("one account only tracks the rate", () => {
    const [lab] = runLab([row("2026-12-07", 0, 10_000, 0, 100, 50)]);
    expect(lab.weeks[0].best).toBeNull();
    expect(lab.weeks[0].pointsPer1kVolume).toBe(5);
  });

  it("experiment arms rotate across wallets by week", () => {
    const accts = Array.from({ length: 10 }, (_, i) => ({ id: `w${i}-x`, wallet: `w${String(i).padStart(2, "0")}`, venue: "x" }));
    const w0 = designExperiment(accts, "x", 50_000, 0), w1 = designExperiment(accts, "x", 50_000, 1);
    expect(new Set(w0.map((a) => a.arm)).size).toBe(ARMS.length);
    expect(w0[0].arm).not.toBe(w1[0].arm);
    expect(w0.find((a) => a.arm === "maker")!.makerVolumeUsd).toBe(40_000);
  });
});
