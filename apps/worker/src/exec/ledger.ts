import type { Fill } from "../types.js";

/** fundTs: when funding was last accrued on this position, so paper funding counts wall time, not just ticks the worker was up. */
export interface Position { sizeBase: number; avgPx: number; fundTs?: number }

export interface AccountBook {
  positions: Record<string, Position>; // by symbol
  realizedPnlUsd: number;
  feesUsd: number;
  fundingUsd: number;
  volumeUsd: number;
  makerVolumeUsd: number;
  dayKey: string;
  dayPnlUsd: number;
}

const today = () => new Date().toISOString().slice(0, 10);

export class Ledger {
  books = new Map<string, AccountBook>();

  book(accountId: string): AccountBook {
    let b = this.books.get(accountId);
    if (!b) this.books.set(accountId, (b = { positions: {}, realizedPnlUsd: 0, feesUsd: 0, fundingUsd: 0, volumeUsd: 0, makerVolumeUsd: 0, dayKey: today(), dayPnlUsd: 0 }));
    if (b.dayKey !== today()) { b.dayKey = today(); b.dayPnlUsd = 0; }
    return b;
  }

  position(accountId: string, symbol: string): Position {
    return this.book(accountId).positions[symbol] ?? { sizeBase: 0, avgPx: 0 };
  }

  applyFill(f: Fill) {
    const b = this.book(f.accountId);
    const p = b.positions[f.symbol] ?? { sizeBase: 0, avgPx: 0 };
    const signed = f.side === "buy" ? f.sizeBase : -f.sizeBase;
    let realized = 0;

    if (p.sizeBase === 0) p.fundTs = f.ts;
    if (p.sizeBase === 0 || Math.sign(p.sizeBase) === Math.sign(signed)) {
      const newSize = p.sizeBase + signed;
      p.avgPx = (p.avgPx * Math.abs(p.sizeBase) + f.px * Math.abs(signed)) / Math.abs(newSize);
      p.sizeBase = newSize;
    } else {
      const closing = Math.min(Math.abs(signed), Math.abs(p.sizeBase));
      realized = closing * (f.px - p.avgPx) * Math.sign(p.sizeBase);
      const newSize = p.sizeBase + signed;
      if (Math.sign(newSize) !== Math.sign(p.sizeBase) && newSize !== 0) p.avgPx = f.px; // flipped
      p.sizeBase = Math.abs(newSize) < 1e-12 ? 0 : newSize;
      if (p.sizeBase === 0) { p.avgPx = 0; p.fundTs = undefined; }
    }

    b.positions[f.symbol] = p;
    b.realizedPnlUsd += realized;
    b.dayPnlUsd += realized - f.feeUsd;
    b.feesUsd += f.feeUsd;
    const notional = f.sizeBase * f.px;
    b.volumeUsd += notional;
    if (f.maker) b.makerVolumeUsd += notional;
  }

  /** Funding payment: positive fundingHourly means longs pay shorts. */
  accrueFunding(accountId: string, symbol: string, markPx: number, fundingHourly: number, hours: number) {
    const p = this.position(accountId, symbol);
    if (!p.sizeBase) return 0;
    const pay = -p.sizeBase * markPx * fundingHourly * hours;
    const b = this.book(accountId);
    b.fundingUsd += pay;
    b.dayPnlUsd += pay;
    return pay;
  }

  unrealized(accountId: string, marks: Map<string, number>) {
    let u = 0;
    for (const [sym, p] of Object.entries(this.book(accountId).positions)) {
      const m = marks.get(sym);
      if (m && p.sizeBase) u += p.sizeBase * (m - p.avgPx);
    }
    return u;
  }

  notional(accountId: string, marks: Map<string, number>) {
    let n = 0;
    for (const [sym, p] of Object.entries(this.book(accountId).positions)) n += Math.abs(p.sizeBase) * (marks.get(sym) ?? p.avgPx);
    return n;
  }
}
