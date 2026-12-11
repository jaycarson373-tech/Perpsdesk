import type { PointsEntry } from "./points.js";

/**
 * Points lab: work out a venue's points formula from our own accounts, week by week, and catch it when the venue
 * changes the formula (most programs retune weekly).
 *
 * Most programs pay a share of a fixed weekly pool: points_i = pool x score_i / sum(score). Inside one week that is
 * just points = c x score, so we fit each candidate score through the origin and keep the one that explains the
 * week best. c moves when the pool or the crowd changes; the winning score changes when the formula does.
 * Two-driver fits (taker + maker, volume + OI) give the maker multiplier and the OI weight directly.
 */

export interface Hypothesis {
  id: string;
  label: string;
  score: (r: PointsEntry) => number;
}

const taker = (r: PointsEntry) => Math.max(0, r.volumeUsd - r.makerVolumeUsd);
const oiDays = (r: PointsEntry) => r.avgOpenInterestUsd * Math.max(1, r.activeDays || 7);

export const HYPOTHESES: Hypothesis[] = [
  { id: "volume", label: "volume", score: (r) => r.volumeUsd },
  { id: "taker", label: "taker volume only", score: taker },
  { id: "maker", label: "maker volume only", score: (r) => r.makerVolumeUsd },
  { id: "fees", label: "fees paid", score: (r) => r.feesUsd },
  { id: "oi", label: "open interest x days", score: oiDays },
  { id: "sqrtVolume", label: "sqrt(volume) (anti-whale)", score: (r) => Math.sqrt(Math.max(0, r.volumeUsd)) },
  { id: "logVolume", label: "log(1 + volume)", score: (r) => Math.log1p(Math.max(0, r.volumeUsd)) },
  { id: "volumeCapOi", label: "volume capped at 250x avg OI (Imperial-style)", score: (r) => Math.min(r.volumeUsd, 250 * r.avgOpenInterestUsd) },
  { id: "trades", label: "trade count", score: (r) => r.tradeCount },
  { id: "activeDays", label: "active days", score: (r) => r.activeDays },
  { id: "loss", label: "realized loss", score: (r) => Math.max(0, -r.pnlUsd) },
  { id: "volumeBoost", label: "volume x published boost", score: (r) => r.volumeUsd * (r.multiplier ?? 1) },
  { id: "volumeCapOiBoost", label: "OI-capped volume x published boost", score: (r) => Math.min(r.volumeUsd, 250 * r.avgOpenInterestUsd) * (r.multiplier ?? 1) },
];

export interface HypothesisFit {
  id: string;
  label: string;
  /** Fitted mix for the two-driver formulas (maker multiplier, or $ volume per OI $-day). */
  param?: number;
  /** Points per unit of score. */
  c: number;
  /** R^2 against the mean (can go negative when the score is useless). */
  r2: number;
  /** Rank correlation: survives curves the linear fit misses. */
  spearman: number;
}

export interface WeekFit {
  week: string;
  venue: string;
  accounts: number;
  points: number;
  volumeUsd: number;
  pointsPer1kVolume: number;
  best: HypothesisFit | null;
  ranking: HypothesisFit[];
  /** points = a x taker + b x maker; makerMultiplier = b / a. */
  makerMultiplier: number | null;
  /** points = a x volume + b x OI-days; oiWeight = b / a, i.e. $ of volume one $-day of OI is worth. */
  oiWeight: number | null;
  /** Last week's best formula used to predict this week: mean abs % error. */
  carryOverErrorPct: number | null;
  flags: string[];
}

export interface VenueLab {
  venue: string;
  weeks: WeekFit[];
  /** Latest week's view in one line. */
  verdict: string;
}

const sum = (a: number[]) => a.reduce((s, v) => s + v, 0);

function ranks(x: number[]): number[] {
  const idx = x.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const r = new Array<number>(x.length);
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    for (let k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2;
    i = j + 1;
  }
  return r;
}

function pearson(x: number[], y: number[]) {
  const n = x.length, mx = sum(x) / n, my = sum(y) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
}

const r2Of = (y: number[], pred: number[]) => {
  const my = sum(y) / y.length, tot = sum(y.map((v) => (v - my) ** 2));
  return tot ? 1 - sum(y.map((v, i) => (v - pred[i]) ** 2)) / tot : 0;
};

export function fitHypothesis(rows: PointsEntry[], h: Hypothesis, param?: number): HypothesisFit {
  const s = rows.map(h.score), y = rows.map((r) => r.points);
  const ss = sum(s.map((v) => v * v));
  const c = ss ? sum(s.map((v, i) => v * y[i])) / ss : 0;
  return { id: h.id, label: h.label, param, c, r2: r2Of(y, s.map((v) => c * v)), spearman: pearson(ranks(s), ranks(y)) };
}

/** Two-driver formulas with the mix fixed at `param`. */
function mixed(id: "takerMaker" | "volumeOi", param: number): Hypothesis {
  return id === "takerMaker"
    ? { id, label: `taker + ${param.toFixed(2)}x maker`, score: (r) => taker(r) + param * r.makerVolumeUsd }
    : { id, label: `volume + ${param.toFixed(2)}x OI-days`, score: (r) => r.volumeUsd + param * oiDays(r) };
}

const hypothesisOf = (f: HypothesisFit): Hypothesis =>
  f.id === "takerMaker" || f.id === "volumeOi" ? mixed(f.id, f.param ?? 0) : HYPOTHESES.find((h) => h.id === f.id)!;

/** Two drivers through the origin; returns [a, b] or null when the drivers can't be separated in this data. */
function fit2(x1: number[], x2: number[], y: number[]): [number, number] | null {
  const a11 = sum(x1.map((v) => v * v)), a22 = sum(x2.map((v) => v * v)), a12 = sum(x1.map((v, i) => v * x2[i]));
  const b1 = sum(x1.map((v, i) => v * y[i])), b2 = sum(x2.map((v, i) => v * y[i]));
  const det = a11 * a22 - a12 * a12;
  if (!a11 || !a22 || Math.abs(det) < 1e-9 * a11 * a22) return null; // collinear: every account did the same mix
  return [(b1 * a22 - b2 * a12) / det, (a11 * b2 - a12 * b1) / det];
}

const ratio = (ab: [number, number] | null) => (ab && ab[0] > 0 ? ab[1] / ab[0] : null);

export interface LabOptions {
  /** A week whose carry-over error is above this is flagged as a formula change. */
  changeErrorPct?: number;
  /** Week-on-week move in points per $1k volume that gets flagged. */
  rateChangePct?: number;
}

export function weekFit(rows: PointsEntry[], venue: string, week: string, prev?: WeekFit, prevRows?: PointsEntry[], opts: LabOptions = {}, pastErrors: number[] = []): WeekFit {
  const rs = rows.filter((r) => r.venue === venue && r.week === week);
  const pts = sum(rs.map((r) => r.points)), vol = sum(rs.map((r) => r.volumeUsd));
  const flags: string[] = [];
  const y = rs.map((r) => r.points);
  const makerMultiplier = rs.length >= 3 ? ratio(fit2(rs.map(taker), rs.map((r) => r.makerVolumeUsd), y)) : null;
  const oiWeight = rs.length >= 3 ? ratio(fit2(rs.map((r) => r.volumeUsd), rs.map(oiDays), y)) : null;
  const fits = rs.length >= 2 ? HYPOTHESES.map((h) => fitHypothesis(rs, h)) : [];
  // Two-driver formulas cost a parameter, so they only win when they beat every one-driver formula clearly.
  const extra: HypothesisFit[] = [];
  if (makerMultiplier != null && makerMultiplier > 0) extra.push(fitHypothesis(rs, mixed("takerMaker", makerMultiplier), makerMultiplier));
  if (oiWeight != null && oiWeight > 0) extra.push(fitHypothesis(rs, mixed("volumeOi", oiWeight), oiWeight));
  const bestSingle = Math.max(-Infinity, ...fits.filter((f) => f.c > 0).map((f) => f.r2));
  const order = (id: string) => { const i = HYPOTHESES.findIndex((h) => h.id === id); return i < 0 ? HYPOTHESES.length : i; };
  const ranking = [...fits, ...extra.filter((f) => f.r2 > bestSingle + 0.02)].filter((f) => f.c > 0).sort((a, b) => b.r2 - a.r2 || b.spearman - a.spearman);
  // Ties (e.g. volume vs volume-capped when nobody hit the cap) go to the simpler, earlier hypothesis.
  const best = ranking.length ? ranking.filter((f) => f.r2 >= ranking[0].r2 - 1e-6).sort((a, b) => order(a.id) - order(b.id))[0] : null;

  let carryOverErrorPct: number | null = null;
  if (prev?.best && prevRows) {
    // Same formula, pool rescaled to this week's total: if the formula didn't change, shares should still line up.
    const h = hypothesisOf(prev.best);
    const s = rs.map(h.score), tot = sum(s);
    if (tot > 0 && pts > 0) {
      const errs = rs.map((r, i) => Math.abs(r.points - (pts * s[i]) / tot) / Math.max(r.points, pts / rs.length / 10));
      carryOverErrorPct = (sum(errs) / errs.length) * 100;
      // Real cohorts are noisy: a change is an error well above this venue's usual week-to-week miss, not a fixed number.
      const usual = pastErrors.length >= 2 ? [...pastErrors].sort((a, b) => a - b)[Math.floor(pastErrors.length / 2)] : 0;
      if (rs.length >= 2 && carryOverErrorPct > Math.max(opts.changeErrorPct ?? 25, 2 * usual)) flags.push(`last week's formula (${h.label}) misses this week by ${carryOverErrorPct.toFixed(0)}%: formula probably changed`);
    }
    const prevNow = fitHypothesis(rs, h, prev.best.param);
    if (best && best.id !== prev.best.id && best.r2 >= 0.6 && best.r2 - prevNow.r2 > 0.1)
      flags.push(`best fit moved from "${prev.best.label}" to "${best.label}"`);
  }
  const p1k = vol ? (pts / vol) * 1000 : 0;
  if (prev && prev.pointsPer1kVolume > 0 && p1k > 0) {
    const ch = (p1k / prev.pointsPer1kVolume - 1) * 100;
    if (Math.abs(ch) > (opts.rateChangePct ?? 25)) flags.push(`points per $1k volume ${ch > 0 ? "up" : "down"} ${Math.abs(ch).toFixed(0)}% (${prev.pointsPer1kVolume.toFixed(3)} -> ${p1k.toFixed(3)}): pool or crowd changed`);
  }
  if (prev?.makerMultiplier != null && makerMultiplier != null && Math.abs(makerMultiplier - prev.makerMultiplier) > 0.3 * Math.max(0.5, Math.abs(prev.makerMultiplier)))
    flags.push(`maker multiplier ${prev.makerMultiplier.toFixed(2)}x -> ${makerMultiplier.toFixed(2)}x`);
  if (rs.length >= 2 && best && best.r2 < 0.5) flags.push(`nothing fits well (best R2 ${best.r2.toFixed(2)}): add rows that vary more, or a boost/multiplier is hidden`);
  if (rs.length === 1) flags.push("one account: only the rate is tracked; add accounts on this venue to separate drivers");
  return { week, venue, accounts: rs.length, points: pts, volumeUsd: vol, pointsPer1kVolume: p1k, best, ranking: ranking.slice(0, 5), makerMultiplier, oiWeight, carryOverErrorPct, flags };
}

export function runLab(rows: PointsEntry[], opts: LabOptions = {}): VenueLab[] {
  const venues = [...new Set(rows.map((r) => r.venue))].sort();
  return venues.map((venue) => {
    const weeks = [...new Set(rows.filter((r) => r.venue === venue).map((r) => r.week))].sort();
    const out: WeekFit[] = [];
    weeks.forEach((w, i) => {
      const prevRows = i ? rows.filter((r) => r.venue === venue && r.week === weeks[i - 1]) : undefined;
      out.push(weekFit(rows, venue, w, out[i - 1], prevRows, opts, out.map((x) => x.carryOverErrorPct).filter((x): x is number => x != null)));
    });
    const last = out[out.length - 1];
    const bits = [last.best ? `best fit: ${last.best.label} (R2 ${last.best.r2.toFixed(2)})` : `${last.accounts} account(s): too few to fit`];
    if (last.makerMultiplier != null) bits.push(`maker counts ${last.makerMultiplier.toFixed(2)}x taker`);
    if (last.oiWeight != null) bits.push(`$1 OI-day = $${last.oiWeight.toFixed(2)} volume`);
    bits.push(`${last.pointsPer1kVolume.toFixed(3)} pts per $1k`);
    if (last.flags.some((f) => /formula probably changed|best fit moved|maker multiplier/.test(f))) bits.push("CHANGED this week");
    return { venue, weeks: out, verdict: bits.join("; ") };
  });
}

/* ---------- Experiment design ---------- */

export interface Arm {
  id: string;
  label: string;
  /** What this arm isolates against the base arm. */
  tests: string;
  volumeX: number;
  makerShare: number;
  /** Average OI held, as a fraction of base weekly volume. */
  oiFrac: number;
  tradesX: number;
  activeDays: number;
}

/** One driver changed per arm against base, so each driver's effect is readable straight off the points. */
export const ARMS: Arm[] = [
  { id: "base", label: "base", tests: "reference", volumeX: 1, makerShare: 0, oiFrac: 0.005, tradesX: 1, activeDays: 7 },
  { id: "maker", label: "maker-heavy", tests: "maker multiplier", volumeX: 1, makerShare: 0.8, oiFrac: 0.005, tradesX: 1, activeDays: 7 },
  { id: "vol2x", label: "2x volume", tests: "linear vs sqrt/log/cap", volumeX: 2, makerShare: 0, oiFrac: 0.005, tradesX: 1, activeDays: 7 },
  { id: "oi", label: "hold OI", tests: "OI weight and volume-per-OI caps", volumeX: 1, makerShare: 0, oiFrac: 0.05, tradesX: 1, activeDays: 7 },
  { id: "trades", label: "many small trades", tests: "trade count", volumeX: 1, makerShare: 0, oiFrac: 0.005, tradesX: 5, activeDays: 7 },
  { id: "days", label: "one active day", tests: "streak / active-day boosts", volumeX: 1, makerShare: 0, oiFrac: 0.005, tradesX: 1, activeDays: 1 },
  { id: "floor", label: "near-zero", tests: "fixed per-account floor (login, streak, rank)", volumeX: 0.05, makerShare: 0, oiFrac: 0.005, tradesX: 0.2, activeDays: 7 },
];

export interface Assignment {
  accountId: string;
  wallet: string;
  venue: string;
  arm: string;
  label: string;
  tests: string;
  volumeUsd: number;
  makerVolumeUsd: number;
  avgOiUsd: number;
  trades: number;
  activeDays: number;
}

/**
 * Assign this venue's accounts to arms for one week. Arms rotate by week number so every wallet cycles through every
 * arm (a wallet with an odd boost doesn't bias one driver). With fewer accounts than arms, only the first arms run
 * this week and the rest come up in later weeks; one account means one arm per week (rate tracking only).
 */
export function designExperiment(accounts: { id: string; wallet: string; venue: string }[], venue: string, baseWeeklyVolumeUsd: number, weekIndex = 0, baseTrades = 100): Assignment[] {
  const acc = accounts.filter((a) => a.venue === venue).sort((a, b) => a.wallet.localeCompare(b.wallet) || a.id.localeCompare(b.id));
  return acc.map((a, i) => {
    const arm = ARMS[(i + weekIndex) % ARMS.length];
    const volumeUsd = baseWeeklyVolumeUsd * arm.volumeX;
    return {
      accountId: a.id, wallet: a.wallet, venue, arm: arm.id, label: arm.label, tests: arm.tests,
      volumeUsd, makerVolumeUsd: volumeUsd * arm.makerShare, avgOiUsd: baseWeeklyVolumeUsd * arm.oiFrac,
      trades: Math.max(1, Math.round(baseTrades * arm.tradesX)), activeDays: arm.activeDays,
    };
  });
}

/* ---------- Report ---------- */

const f2 = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "-" : v.toFixed(d));

export function renderLabMd(labs: VenueLab[]): string {
  const out = ["# Points lab", "", "Per venue, per week: which formula explains our accounts' points, and what moved since last week.", ""];
  if (!labs.length) out.push("No points rows yet. Log a week on the Points page (or POST /api/points).", "");
  for (const l of labs) {
    out.push(`## ${l.venue}`, "", l.verdict, "", "| week | accts | points | volume | pts/$1k | best fit | R2 | maker x | $ vol per OI-day | carry-over err | flags |", "|---|---|---|---|---|---|---|---|---|---|---|");
    for (const w of l.weeks)
      out.push(`| ${w.week} | ${w.accounts} | ${w.points.toFixed(0)} | ${Math.round(w.volumeUsd).toLocaleString("en-US")} | ${w.pointsPer1kVolume.toFixed(3)} | ${w.best?.label ?? "-"} | ${f2(w.best?.r2)} | ${f2(w.makerMultiplier)} | ${f2(w.oiWeight)} | ${w.carryOverErrorPct == null ? "-" : `${w.carryOverErrorPct.toFixed(0)}%`} | ${w.flags.join("; ") || "-"} |`);
    const last = l.weeks[l.weeks.length - 1];
    if (last.ranking.length) {
      out.push("", `Top formulas, ${last.week}:`, "", "| formula | pts per unit | R2 | rank corr |", "|---|---|---|---|");
      for (const r of last.ranking) out.push(`| ${r.label} | ${r.c.toPrecision(3)} | ${r.r2.toFixed(2)} | ${r.spearman.toFixed(2)} |`);
    }
    out.push("");
  }
  return out.join("\n");
}
