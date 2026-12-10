import { randomUUID } from "node:crypto";
import type { AccountOverride } from "../settings/schema.js";
import { FSVO_VARIANTS } from "../settings/schema.js";
import { readJson, writeJson } from "../store/store.js";

/**
 * Weekly optimiser, ported from perpbot/optimizer.py and made approve/apply.
 * Score per account = net PnL (realized + unrealized + funding - fees) + points x point value.
 * Every run: top quarter with a positive score -> size x1.25 (capped by the risk limits);
 * bottom quarter with a negative score -> re-seeded from the best account running the same strategy,
 * with leverage and size nudged +-20% (a new variant to test). Accounts that haven't traded are left alone.
 * Proposals wait for approval unless auto-apply is on.
 */
export interface AccountPerf {
  id: string;
  venue: string;
  strategy: string;
  variant: { sizeUsd: number; leverage: number; timeframe?: string; orderStyle: "market" | "limit" };
  capitalUsd: number;
  netUsd: number;
  volumeUsd: number;
  points: number | null;
  active: boolean;
}

export interface Proposal {
  id: string;
  ts: number;
  accountId: string;
  action: "scale_up" | "reseed";
  reason: string;
  score: number;
  from?: string;
  before: AccountOverride;
  set: AccountOverride;
  status: "pending" | "applied" | "rejected";
  decidedAt?: number;
}

export interface AccountScore { accountId: string; venue: string; strategy: string; score: number; optScore: number; costPerPoint: number | null; netUsd: number; points: number | null; volumeUsd: number }

export interface PlanOptions { pointValueUsd: number; maxNotionalPerAccountUsd: number; maxLeverage: number; day: string }

export const scoreOf = (p: AccountPerf, pointValueUsd: number) => p.netUsd + (p.points ?? 0) * pointValueUsd;

/** 0-100: 50 = break-even. A gain of 5% of capital is ~88, a 5% loss ~12. Cost per point <= 0 adds up to +10. */
export function optimisationScore(p: AccountPerf, pointValueUsd: number): number {
  const s = scoreOf(p, pointValueUsd);
  const scale = Math.max(1, p.capitalUsd * 0.05);
  let v = 50 + 50 * Math.tanh(s / scale);
  if (p.points && p.points > 0 && -p.netUsd / p.points <= 0) v += 10;
  return Math.max(0, Math.min(100, Math.round(v)));
}

export function scores(perf: AccountPerf[], pointValueUsd: number): AccountScore[] {
  return perf
    .filter((p) => p.volumeUsd > 0 || p.points)
    .map((p) => ({
      accountId: p.id, venue: p.venue, strategy: p.strategy, netUsd: p.netUsd, points: p.points, volumeUsd: p.volumeUsd,
      score: scoreOf(p, pointValueUsd), optScore: optimisationScore(p, pointValueUsd),
      costPerPoint: p.points ? -p.netUsd / p.points : null,
    }))
    .sort((a, b) => b.score - a.score);
}

/** Deterministic per account and day, so re-running the planner gives the same proposal. */
function rng(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}
const round = (x: number, d = 2) => Number(x.toFixed(d));

export function plan(perf: AccountPerf[], o: PlanOptions): Proposal[] {
  const rows = perf.filter((p) => p.active && p.volumeUsd > 0).map((p) => ({ p, s: scoreOf(p, o.pointValueUsd) }));
  if (rows.length < 4) return [];
  rows.sort((a, b) => b.s - a.s);
  const q = Math.max(1, Math.floor(rows.length / 4));
  const best = new Map<string, AccountPerf>();
  for (const r of rows) if (!best.has(r.p.strategy) && r.s > 0) best.set(r.p.strategy, r.p);
  const now = Date.now();
  const out: Proposal[] = [];
  const sizeCap = (lev: number) => o.maxNotionalPerAccountUsd / Math.max(1, lev);

  for (const { p, s } of rows.slice(0, q)) {
    if (s <= 0) continue;
    const size = round(Math.min(sizeCap(p.variant.leverage), p.variant.sizeUsd * 1.25));
    if (size <= p.variant.sizeUsd) continue;
    out.push({ id: randomUUID(), ts: now, accountId: p.id, action: "scale_up", score: round(s), status: "pending",
      reason: `Top quarter (score ${round(s)}): size x1.25`, before: { sizeUsd: p.variant.sizeUsd }, set: { sizeUsd: size } });
  }
  for (const { p, s } of rows.slice(-q)) {
    if (s >= 0) continue;
    const donor = best.get(p.strategy);
    if (!donor || donor.id === p.id) continue;
    const r = rng(`${p.id}:${o.day}`);
    const lev = round(Math.min(o.maxLeverage, Math.max(1, donor.variant.leverage * (0.8 + 0.4 * r()))), 1);
    const size = round(Math.min(sizeCap(lev), donor.variant.sizeUsd * (0.8 + 0.4 * r())));
    const set: AccountOverride = { leverage: lev, sizeUsd: size, orderStyle: donor.variant.orderStyle };
    const tf = donor.variant.timeframe;
    if (tf && (FSVO_VARIANTS as readonly string[]).includes(tf)) set.timeframe = tf as AccountOverride["timeframe"];
    out.push({ id: randomUUID(), ts: now, accountId: p.id, action: "reseed", score: round(s), status: "pending", from: donor.id,
      reason: `Bottom quarter (score ${round(s)}): copy ${donor.id}'s settings, +-20%`,
      before: { leverage: p.variant.leverage, sizeUsd: p.variant.sizeUsd, orderStyle: p.variant.orderStyle, ...(p.variant.timeframe ? { timeframe: p.variant.timeframe as AccountOverride["timeframe"] } : {}) },
      set });
  }
  return out;
}

/** Proposals + when the planner last ran, kept in DATA_DIR/optimizer.json. */
export interface OptimizerState { lastPlannedAt: number | null; proposals: Proposal[] }
export const loadOptimizer = (): OptimizerState => readJson<OptimizerState>("optimizer", { lastPlannedAt: null, proposals: [] });
export const saveOptimizer = (s: OptimizerState) => writeJson("optimizer", { ...s, proposals: s.proposals.slice(-500) });
