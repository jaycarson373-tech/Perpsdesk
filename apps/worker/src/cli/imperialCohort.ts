import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { PointsEntry } from "../points/points.js";
import { renderLabMd, runLab } from "../points/lab.js";

/**
 * Imperial's points board is public, so the whole field is a cohort for the points lab, not just our accounts.
 *   npm run points:imperial                 last 8 finalized weeks, top 100 per week, boost history for the top 60 wallets
 *   npm run points:imperial -- --weeks 12 --pages 2 --history 100
 * Writes DATA_DIR/imperial_public.jsonl (PointsEntry rows, venue "imperial-public") and DATA_DIR/points_lab_imperial.md.
 * Read-only public GETs (documented limit 600/min per IP); we stay far under it.
 */
const BASE = process.env.IMPERIAL_API ?? "https://api.imperial.trade/api/v1";
const args = process.argv.slice(2);
const arg = (k: string, d: number) => { const i = args.indexOf(k); return i >= 0 ? Number(args[i + 1]) : d; };
const dataDir = process.env.DATA_DIR ?? "./data";

const Week = z.object({ weekNumber: z.number(), startedAt: z.number(), endedAt: z.number(), finalized: z.boolean() });
const Entry = z.object({
  wallet: z.string(), username: z.string().nullish(), pointsMicros: z.number(), totalPnlUsdMicros: z.number().nullish(),
  totalVolumeUsdMicros: z.number().nullish(), totalTrades: z.number().nullish(), legatusBonusBps: z.number().nullish(),
});
const Board = z.object({ entries: z.array(Entry), hasMore: z.boolean().optional() });
const HistWeek = z.object({
  weekNumber: z.number(), finalized: z.boolean().optional(), volumeUsdMicros: z.number().nullish(), totalMultiplierBps: z.number().nullish(),
  finalScoreMicros: z.number().nullish(), pointsAwardedMicros: z.number().nullish(),
}).passthrough();
const Hist = z.object({ weeks: z.array(HistWeek) });

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function get<T>(path: string, schema: z.ZodType<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(`${BASE}${path}`, { signal: AbortSignal.timeout(15_000), headers: { accept: "application/json" } });
      if (!res.ok) throw new Error(`${res.status} ${path}`);
      return schema.parse(await res.json());
    } catch (e) {
      if (i >= 2) throw e;
      await pause(1000 * (i + 1));
    }
  }
}

const M = 1e6;
const nWeeks = arg("--weeks", 8), pages = arg("--pages", 1), nHist = arg("--history", 60);

const weeks = (await get("/points/weeks", z.array(Week))).filter((w) => w.finalized).sort((a, b) => b.weekNumber - a.weekNumber).slice(0, nWeeks).reverse();
const iso = (w: z.infer<typeof Week>) => new Date(w.startedAt * 1000).toISOString().slice(0, 10);
const rows = new Map<string, PointsEntry>();
const volByWallet = new Map<string, number>();

for (const w of weeks) {
  for (let p = 0; p < pages; p++) {
    const b = await get(`/points/leaderboard?period=week&week_number=${w.weekNumber}&sort_by=points&sort_direction=desc&limit=100&offset=${p * 100}`, Board);
    for (const e of b.entries) {
      const vol = (e.totalVolumeUsdMicros ?? 0) / M;
      if (vol <= 0) continue;
      rows.set(`${w.weekNumber}:${e.wallet}`, {
        week: iso(w), accountId: e.username ? `${e.username}` : e.wallet.slice(0, 12), wallet: e.wallet, venue: "imperial-public", strategy: "public",
        volumeUsd: vol, makerVolumeUsd: 0, avgOpenInterestUsd: 0, feesUsd: vol * 1e-4, pnlUsd: (e.totalPnlUsdMicros ?? 0) / M,
        tradeCount: e.totalTrades ?? 0, activeDays: 0, points: e.pointsMicros / M,
        note: `wk${w.weekNumber}${e.pointsMicros / M >= 2999.99 ? " capped-3000" : ""}`,
      });
      if (!e.wallet.startsWith("anon-")) volByWallet.set(e.wallet, (volByWallet.get(e.wallet) ?? 0) + vol);
    }
    if (!b.hasMore) break;
    await pause(150);
  }
}

// Boost history for the biggest non-anonymous wallets: adds the multiplier the venue applied each week.
const top = [...volByWallet.entries()].sort((a, b) => b[1] - a[1]).slice(0, nHist).map(([w]) => w);
let withBoost = 0;
const scoreRatio = new Map<string, number>(); // finalScore / (volume x boost) = eligible share of volume x the week's scale
for (const wallet of top) {
  try {
    const h = await get(`/points/history/${wallet}`, Hist);
    for (const hw of h.weeks) {
      const r = rows.get(`${hw.weekNumber}:${wallet}`);
      if (r && hw.totalMultiplierBps) { r.multiplier = hw.totalMultiplierBps / 1e4; withBoost++; }
      if (r && hw.finalScoreMicros && hw.totalMultiplierBps) scoreRatio.set(`${hw.weekNumber}:${wallet}`, hw.finalScoreMicros / M / (r.volumeUsd * (hw.totalMultiplierBps / 1e4)));
    }
  } catch (e) {
    console.warn(`history ${wallet.slice(0, 8)}: ${e instanceof Error ? e.message : e}`);
  }
  await pause(120);
}

const all = [...rows.values()];
// Capped wallets (exactly 3,000) would bend every fit; the lab sees them in the notes but fits without them.
const fit = all.filter((r) => !r.note?.includes("capped"));
writeFileSync(join(dataDir, "imperial_public.jsonl"), all.map((r) => JSON.stringify(r)).join("\n") + "\n");
const labs = runLab(fit);
// Boost-only sub-cohort: wallets whose weekly multiplier we know (tests "volume x boost" directly).
const boosted = runLab(fit.filter((r) => r.multiplier !== undefined).map((r) => ({ ...r, venue: "imperial-public (with boosts)" })));
// Eligible share: the week's scale is what an unconstrained wallet gets (90th percentile of the ratio); below it is volume
// the venue threw away (over 250x OI, or closed inside 10 minutes).
const eligRows: string[] = ["## How much volume actually counted (wallets with boost history)", "", "| week | wallets | scale | median counted | volume-weighted counted | worst wallets (counted %) |", "|---|---|---|---|---|---|"];
for (const w of weeks) {
  const xs = [...scoreRatio.entries()].filter(([k]) => k.startsWith(`${w.weekNumber}:`)).map(([k, v]) => ({ v, vol: rows.get(k)!.volumeUsd, name: rows.get(k)!.accountId }));
  if (xs.length < 3) continue;
  const sorted = xs.map((x) => x.v).sort((a, b) => a - b);
  const scale = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))];
  const frac = xs.map((x) => ({ ...x, f: Math.min(1, x.v / scale) }));
  const med = frac.map((x) => x.f).sort((a, b) => a - b)[Math.floor(frac.length / 2)];
  const vw = frac.reduce((s, x) => s + x.f * x.vol, 0) / frac.reduce((s, x) => s + x.vol, 0);
  const worst = [...frac].sort((a, b) => a.f - b.f).slice(0, 3).map((x) => `${x.name} ${(x.f * 100).toFixed(0)}% of $${(x.vol / 1e6).toFixed(1)}M`).join(", ");
  eligRows.push(`| ${w.weekNumber} (${iso(w)}) | ${xs.length} | ${scale.toFixed(2)} | ${(med * 100).toFixed(0)}% | ${(vw * 100).toFixed(0)}% | ${worst} |`);
}
const md = [
  `Imperial public cohort: weeks ${weeks[0]?.weekNumber}-${weeks[weeks.length - 1]?.weekNumber}, ${all.length} wallet-weeks (${all.length - fit.length} at the 3,000 cap left out of fits), ${withBoost} with the venue's own boost multiplier.`,
  "",
  renderLabMd([...labs, ...boosted]),
  eligRows.join("\n"),
  "",
].join("\n");
const out = join(dataDir, "points_lab_imperial.md");
writeFileSync(out, md);
console.log(md);
console.log(`Wrote ${out}`);
