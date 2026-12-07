import { z } from "zod";

/** Mirrors apps/worker/src/points/points.ts PointsEntry. */
export const PointsEntrySchema = z.object({
  week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "week must be YYYY-MM-DD"),
  accountId: z.string().min(1),
  wallet: z.string().min(1),
  venue: z.string().min(1),
  strategy: z.string().min(1),
  volumeUsd: z.number().finite().nonnegative(),
  makerVolumeUsd: z.number().finite().nonnegative().default(0),
  avgOpenInterestUsd: z.number().finite().nonnegative().default(0),
  feesUsd: z.number().finite().default(0),
  pnlUsd: z.number().finite().default(0),
  tradeCount: z.number().finite().nonnegative().default(0),
  activeDays: z.number().finite().min(0).max(7).default(0),
  points: z.number().finite(),
  note: z.string().max(200).optional(),
});

export const PointsBatchSchema = z.array(PointsEntrySchema).min(1).max(500);
export const KillSchema = z.object({ on: z.boolean() });

const Params = z.object({
  latencyMs: z.number(), extraSlipBps: z.number(), legFailProb: z.number(),
  makerQueueShare: z.number(), staleBookMs: z.number(), seed: z.number(),
});

/** Mirrors apps/worker/src/backtest/engine.ts BacktestReport (+ the CLI's --json args). */
export const BacktestReportSchema = z.object({
  strategy: z.string(),
  params: Params,
  ticks: z.number(),
  from: z.number(),
  to: z.number(),
  pnlUsd: z.number(),
  feesUsd: z.number(),
  volumeUsd: z.number(),
  volumeByVenue: z.record(z.number()),
  costPer1mVolumeUsd: z.number(),
  maxDrawdownUsd: z.number(),
  orders: z.number(),
  fills: z.number(),
  makerFills: z.number(),
  failedLegs: z.number(),
  equity: z.array(z.object({ t: z.number(), v: z.number() })).optional(),
  args: z.object({ strategy: z.string(), venues: z.array(z.string()), symbols: z.array(z.string()), synthetic: z.boolean() }).optional(),
});
