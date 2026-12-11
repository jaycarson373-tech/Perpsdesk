import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { allPoints, PointsEntry, weekStart } from "../points/points.js";
import { ARMS, designExperiment, renderLabMd, runLab } from "../points/lab.js";

/**
 * npm run points:lab                      fit every venue's points formula from points.jsonl, week by week
 * npm run points:lab -- --plan imperial   this week's experiment arms for our accounts on a venue
 *        [--base 50000]                   base weekly volume per account for the plan (default 50k)
 * npm run points:lab -- --demo            synthetic cohort with a known formula that changes in week 3 (self-check)
 * Writes DATA_DIR/points_lab.md.
 */
const args = process.argv.slice(2);
const arg = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const dataDir = process.env.DATA_DIR ?? "./data";

function demoRows(): PointsEntry[] {
  // 12 accounts. Weeks 1-2: points = pool share of (taker + 2x maker). Week 3: venue switches to volume capped at 250x OI.
  const rows: PointsEntry[] = [];
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let w = 0; w < 4; w++) {
    const week = new Date(Date.UTC(2026, 10, 16 + 7 * w)).toISOString().slice(0, 10);
    const accts = Array.from({ length: 12 }, (_, i) => {
      const arm = ARMS[(i + w) % ARMS.length];
      const vol = 50_000 * arm.volumeX * (0.8 + 0.4 * rnd());
      return { i, vol, maker: vol * arm.makerShare, oi: 50_000 * arm.oiFrac, trades: 100 * arm.tradesX, days: arm.activeDays };
    });
    const score = accts.map((a) => (w < 2 ? a.vol - a.maker + 2 * a.maker : Math.min(a.vol, 250 * a.oi)));
    const tot = score.reduce((s, v) => s + v, 0);
    accts.forEach((a, k) => rows.push({
      week, accountId: `w${String(a.i % 10 + 1).padStart(2, "0")}-demo-${a.i}`, wallet: `w${a.i % 10 + 1}`, venue: "demo", strategy: "lab",
      volumeUsd: a.vol, makerVolumeUsd: a.maker, avgOpenInterestUsd: a.oi, feesUsd: a.vol * 1e-4, pnlUsd: -a.vol * 5e-5,
      tradeCount: a.trades, activeDays: a.days, points: (15_000 * score[k]) / tot,
    }));
  }
  return rows;
}

if (arg("--plan")) {
  const venue = arg("--plan")!;
  const file = join(dataDir, "accounts.json");
  const accts = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { id: string; wallet: string; venue: string }[]) : [];
  const weekIndex = Math.floor(Date.parse(weekStart()) / (7 * 86_400_000));
  const plan = designExperiment(accts, venue, Number(arg("--base") ?? 50_000), weekIndex);
  if (!plan.length) console.log(`No accounts on ${venue} in ${file}.`);
  else console.table(plan.map((p) => ({ account: p.accountId, arm: p.label, tests: p.tests, volume: Math.round(p.volumeUsd), maker: Math.round(p.makerVolumeUsd), avgOi: Math.round(p.avgOiUsd), trades: p.trades, days: p.activeDays })));
} else {
  const rows = args.includes("--demo") ? demoRows() : allPoints();
  const md = renderLabMd(runLab(rows));
  const out = join(dataDir, args.includes("--demo") ? "points_lab_demo.md" : "points_lab.md");
  writeFileSync(out, md);
  console.log(md);
  console.log(`Wrote ${out}`);
}
