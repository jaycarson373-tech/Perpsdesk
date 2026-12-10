import { describe, expect, it } from "vitest";
import { POINTS_RULES, imperialEligibleVolume, imperialMultiplier, pointsAdvice } from "../src/points/rules.js";

describe("points rules", () => {
  it("caps Imperial eligible volume at 250x average open interest", () => {
    expect(imperialEligibleVolume(300_000, 300)).toEqual({ eligible: 75_000, wasted: 225_000, capBinding: true });
    expect(imperialEligibleVolume(50_000, 1_000).capBinding).toBe(false);
  });
  it("adds Imperial boosts and caps them", () => {
    expect(imperialMultiplier([0.7, 0.5, 0.5])).toBeCloseTo(2.7, 10);
    expect(imperialMultiplier([5, 5])).toBe(7.4);
    expect(imperialMultiplier([5, 5], true)).toBe(7.7);
  });
  it("warns scalping Imperial accounts that hit the cap, and only those", () => {
    const adv = pointsAdvice([
      { id: "W01-imperial", venue: "imperial", volumeUsd: 300_000, notionalUsd: 300 },
      { id: "W02-imperial", venue: "imperial", volumeUsd: 10_000, notionalUsd: 1_000 },
      { id: "W01-real", venue: "real", volumeUsd: 1e6, notionalUsd: 0 },
    ]);
    expect(adv.map((a) => a.accountId)).toEqual(["W01-imperial"]);
  });
  it("marks every driver verified or guess, and verified venues carry a source", () => {
    for (const r of POINTS_RULES) {
      for (const d of r.drivers) expect(["verified", "guess"]).toContain(d.evidence);
      if (r.drivers.some((d) => d.evidence === "verified")) expect(r.source).toMatch(/^https:\/\//);
    }
  });
});
