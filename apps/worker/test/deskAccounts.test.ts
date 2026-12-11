import { describe, expect, it } from "vitest";
import { buildLedger, renderCsv, renderMd, rollup, type SnapAccount } from "../src/cli/deskAccounts.js";

const acct = (id: string, wallet: string, strategy: string, equityUsd: number, volumeUsd: number, variant: Record<string, unknown> = {}): SnapAccount => ({
  id, wallet, venue: id.split("-")[1], strategy, variant, active: true, capitalUsd: 200, equityUsd, realizedPnlUsd: equityUsd - 200, unrealizedPnlUsd: 0,
  feesUsd: 1, fundingUsd: 0, volumeUsd, makerVolumeUsd: volumeUsd / 2, notionalUsd: 100, positions: [],
});

describe("desk ledger", () => {
  const accounts = [
    acct("w01-real", "w01", "fsvo", 190, 10_000, { timeframe: "5m", htf: "15m", colour: "dot", fsvoLength: 14, harmonics: 4 }),
    acct("w01-lighter", "w01", "funding_arb", 204, 2_000),
    acct("w02-real", "w02", "spread_arb", 201, 0),
  ];
  const activity = new Map([["w01-lighter", { trades: 2, symbols: new Set(["XMR"]), faOpens: 1, saOpens: 0 }]]);
  const samples = [{ ts: 0, accounts: [{ id: "w01-real", notionalUsd: 100 }] }, { ts: 24 * 3.6e6, accounts: [{ id: "w01-real", notionalUsd: 300 }] }];
  const rows = buildLedger(accounts, activity, [{ accountId: "w01-real", points: 5 }, { accountId: "w01-real", points: 5 }], samples);

  it("one row per account with cost per point, per $1M and per OI-day", () => {
    expect(rows).toHaveLength(3);
    const r = rows[0];
    expect(r.pnlUsd).toBe(-10);
    expect(r.points).toBe(10);
    expect(r.costPerPoint).toBe(1); // $10 lost / 10 points
    expect(r.costPer1mVol).toBe(1000);
    expect(r.avgOiUsd).toBe(200);
    expect(r.oiDays).toBe(200); // $200 OI held 1 day = 200 $-days
    expect(r.costPer1kOiDay).toBe(50); // $10 / 0.2k $-days
    expect(r.setup).toContain("5m while 15m");
    expect(r.makerPct).toBe(50);
  });

  it("flags which accounts ran funding arb or spread arb", () => {
    expect(rows[1].didFundingArb).toBe(true);
    expect(rows[1].faLegs).toBe(1);
    expect(rows[2].didSpreadArb).toBe(false);
    expect(rows[2].makerPct).toBeNull();
  });

  it("rolls up by wallet and renders md + csv", () => {
    const w = new Map(rollup(rows, (r) => r.wallet));
    expect(w.get("w01")!.n).toBe(2);
    expect(w.get("w01")!.pnl).toBe(-6);
    expect(w.get("w01")!.losers).toBe(1);
    const md = renderMd(rows, { source: "test", hours: 24, generatedAt: new Date(0) });
    expect(md).toContain("## By wallet");
    expect(md).toContain("w01-lighter");
    const csv = renderCsv(rows).trim().split("\n");
    expect(csv).toHaveLength(4);
    expect(csv[0].split(",")).toContain("costPerPoint");
  });
});
