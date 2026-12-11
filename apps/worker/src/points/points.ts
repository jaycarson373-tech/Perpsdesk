import { z } from "zod";
import { append, readAll } from "../store/store.js";

/** One row per account per week — the spreadsheet, as data. */
export const PointsEntry = z.object({
  week: z.string(), // ISO week start, "2026-12-07"
  accountId: z.string(),
  wallet: z.string(),
  venue: z.string(),
  strategy: z.string(),
  volumeUsd: z.number(),
  makerVolumeUsd: z.number().default(0),
  avgOpenInterestUsd: z.number().default(0),
  feesUsd: z.number().default(0),
  pnlUsd: z.number().default(0),
  tradeCount: z.number().default(0),
  activeDays: z.number().default(0),
  points: z.number(),
  /** Total boost multiplier the venue applied (when it publishes one, e.g. Imperial's totalMultiplierBps / 1e4). */
  multiplier: z.number().optional(),
  note: z.string().optional(),
});
export type PointsEntry = z.infer<typeof PointsEntry>;

export const addPoints = (e: PointsEntry) => append("points", PointsEntry.parse(e));
export const allPoints = () => readAll<PointsEntry>("points");

export function weekStart(d = new Date()): string {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); // Monday
  return x.toISOString().slice(0, 10);
}

const COLS: (keyof PointsEntry)[] = ["week", "accountId", "wallet", "venue", "strategy", "volumeUsd", "makerVolumeUsd", "avgOpenInterestUsd", "feesUsd", "pnlUsd", "tradeCount", "activeDays", "points", "note"];

export function toCsv(rows: PointsEntry[]): string {
  const esc = (v: unknown) => (v === undefined ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return [COLS.join(","), ...rows.map((r) => COLS.map((c) => esc(r[c])).join(","))].join("\n");
}

/* ---------- Reverse-engineering a venue's points formula ---------- */

const FEATURES = ["volumeUsd", "makerVolumeUsd", "avgOpenInterestUsd", "feesUsd", "pnlUsd", "tradeCount", "activeDays"] as const;
type Feature = (typeof FEATURES)[number];

export interface PointsModel {
  venue: string;
  rows: number;
  /** Points per unit of each feature (from least squares). */
  coefficients: Record<Feature, number>;
  /** Pearson correlation of each feature with points. */
  correlation: Record<Feature, number>;
  r2: number;
  pointsPer1kVolume: number;
  pointsPerUsdFees: number;
  topDriver: Feature;
}

function corr(x: number[], y: number[]) {
  const n = x.length, mx = x.reduce((a, b) => a + b, 0) / n, my = y.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
}

/** Ridge-regularized least squares via normal equations (small feature count, so Gaussian elimination is fine). */
function ridge(X: number[][], y: number[], lambda = 1e-6): number[] {
  const k = X[0].length;
  const A = Array.from({ length: k }, () => new Array(k).fill(0));
  const b = new Array(k).fill(0);
  for (let r = 0; r < X.length; r++)
    for (let i = 0; i < k; i++) { b[i] += X[r][i] * y[r]; for (let j = 0; j < k; j++) A[i][j] += X[r][i] * X[r][j]; }
  for (let i = 0; i < k; i++) A[i][i] += lambda;
  for (let c = 0; c < k; c++) {
    let p = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    if (Math.abs(A[c][c]) < 1e-18) continue;
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let j = c; j < k; j++) A[r][j] -= f * A[c][j];
      b[r] -= f * b[c];
    }
  }
  return b.map((v, i) => (Math.abs(A[i][i]) < 1e-18 ? 0 : v / A[i][i]));
}

export function fitPointsModel(rows: PointsEntry[], venue: string): PointsModel | null {
  const rs = rows.filter((r) => r.venue === venue);
  if (rs.length < 4) return null;
  const y = rs.map((r) => r.points);
  // Standardize features so ridge treats them evenly, then map back.
  const cols = FEATURES.map((f) => rs.map((r) => Number(r[f] ?? 0)));
  const mu = cols.map((c) => c.reduce((a, b) => a + b, 0) / c.length);
  const sd = cols.map((c, i) => Math.sqrt(c.reduce((a, b) => a + (b - mu[i]) ** 2, 0) / c.length) || 1);
  const ym = y.reduce((a, b) => a + b, 0) / y.length;
  const X = rs.map((_, r) => FEATURES.map((_, i) => (cols[i][r] - mu[i]) / sd[i]));
  const beta = ridge(X, y.map((v) => v - ym), 1e-3).map((b, i) => b / sd[i]);

  const pred = rs.map((_, r) => ym + FEATURES.reduce((s, _, i) => s + beta[i] * (cols[i][r] - mu[i]), 0));
  const ssRes = y.reduce((s, v, i) => s + (v - pred[i]) ** 2, 0);
  const ssTot = y.reduce((s, v) => s + (v - ym) ** 2, 0);
  const correlation = Object.fromEntries(FEATURES.map((f, i) => [f, corr(cols[i], y)])) as Record<Feature, number>;
  const totVol = cols[0].reduce((a, b) => a + b, 0), totFees = cols[3].reduce((a, b) => a + b, 0), totPts = y.reduce((a, b) => a + b, 0);

  return {
    venue,
    rows: rs.length,
    coefficients: Object.fromEntries(FEATURES.map((f, i) => [f, beta[i]])) as Record<Feature, number>,
    correlation,
    r2: ssTot ? 1 - ssRes / ssTot : 0,
    pointsPer1kVolume: totVol ? (totPts / totVol) * 1000 : 0,
    pointsPerUsdFees: totFees ? totPts / totFees : 0,
    topDriver: FEATURES.reduce((a, f) => (Math.abs(correlation[f]) > Math.abs(correlation[a]) ? f : a), FEATURES[0]),
  };
}
