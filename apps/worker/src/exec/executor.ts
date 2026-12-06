import { CONFIG, VENUES } from "../config.js";
import { append } from "../store/store.js";
import type { Fill, OrderBook, OrderIntent } from "../types.js";
import type { Ledger } from "./ledger.js";

export interface RiskContext {
  ledger: Ledger;
  marks: Map<string, number>; // symbol -> mark (venue-agnostic approximation)
  killSwitch: boolean;
  weeklyFeesUsd: number;
}

export type ExecResult = { ok: true; fill?: Fill } | { ok: false; reason: string };

const seen = new Set<string>();

/** Pre-trade checks. Every order passes here, paper or live. */
export function checkRisk(i: OrderIntent, px: number, ctx: RiskContext): string | null {
  if (ctx.killSwitch) return "kill switch on";
  if (seen.has(i.idempotencyKey)) return "duplicate idempotency key";
  const b = ctx.ledger.book(i.accountId);
  if (b.dayPnlUsd <= -CONFIG.risk.dailyLossLimitUsd) return `daily loss limit hit (${b.dayPnlUsd.toFixed(2)})`;
  if (!i.reduceOnly) {
    const after = ctx.ledger.notional(i.accountId, ctx.marks) + i.sizeBase * px;
    if (after > CONFIG.risk.maxNotionalPerAccountUsd) return `notional cap (${after.toFixed(0)} > ${CONFIG.risk.maxNotionalPerAccountUsd})`;
    if (ctx.weeklyFeesUsd >= CONFIG.risk.weeklyFeeBudgetUsd) return `desk weekly fee budget exhausted ($${CONFIG.risk.weeklyFeeBudgetUsd})`;
  }
  return null;
}

/** Paper executor: fills market orders against the book (walking levels), limit orders at limit if marketable. */
export function paperExecute(i: OrderIntent, book: OrderBook, ctx: RiskContext): ExecResult {
  const levels = i.side === "buy" ? book.asks : book.bids;
  if (!levels.length) return { ok: false, reason: "empty book" };

  let remaining = i.sizeBase, cost = 0;
  for (const [px, sz] of levels) {
    if (i.type === "limit" && i.limitPx !== undefined && (i.side === "buy" ? px > i.limitPx : px < i.limitPx)) break;
    const take = Math.min(remaining, sz);
    cost += take * px;
    remaining -= take;
    if (remaining <= 1e-12) break;
  }
  const filled = i.sizeBase - remaining;
  if (filled <= 0) return { ok: false, reason: "not marketable" };
  const avgPx = cost / filled;

  const reason = checkRisk(i, avgPx, ctx);
  if (reason) return { ok: false, reason };

  // Audit row BEFORE the (simulated) broadcast — same discipline as live.
  append("audit", { ts: Date.now(), mode: "paper", ...i });
  seen.add(i.idempotencyKey);

  const fee = filled * avgPx * (VENUES[i.venue]?.takerFee ?? 0.0005);
  const fill: Fill = { idempotencyKey: i.idempotencyKey, accountId: i.accountId, venue: i.venue, symbol: i.symbol, side: i.side, sizeBase: filled, px: avgPx, feeUsd: fee, maker: false, ts: Date.now() };
  ctx.ledger.applyFill(fill);
  append("fills", { mode: "paper", ...fill });
  return { ok: true, fill };
}

/** Records a maker fill from the MM simulator through the same risk + audit path. */
export function paperMakerFill(i: OrderIntent, px: number, ctx: RiskContext): ExecResult {
  const reason = checkRisk(i, px, ctx);
  if (reason) return { ok: false, reason };
  append("audit", { ts: Date.now(), mode: "paper", ...i, limitPx: px });
  seen.add(i.idempotencyKey);
  const fee = i.sizeBase * px * (VENUES[i.venue]?.makerFee ?? 0.0002);
  const fill: Fill = { idempotencyKey: i.idempotencyKey, accountId: i.accountId, venue: i.venue, symbol: i.symbol, side: i.side, sizeBase: i.sizeBase, px, feeUsd: fee, maker: true, ts: Date.now() };
  ctx.ledger.applyFill(fill);
  append("fills", { mode: "paper", ...fill });
  return { ok: true, fill };
}

/**
 * Live execution is deliberately not wired yet. Each venue signs differently
 * (Hyperliquid: EIP-712 via @nktkas/hyperliquid, Pacifica: Ed25519 over sorted JSON, Lighter: its signer SDK).
 * Enable per venue only after paper results justify it: LIVE_TRADING=true AND DRY_RUN=false.
 */
export async function liveExecute(i: OrderIntent): Promise<ExecResult> {
  if (!CONFIG.liveTrading || CONFIG.dryRun) return { ok: false, reason: "live trading disabled (LIVE_TRADING=false or DRY_RUN=true)" };
  append("audit", { ts: Date.now(), mode: "live", ...i });
  return { ok: false, reason: `no live signer implemented for ${i.venue} yet` };
}
