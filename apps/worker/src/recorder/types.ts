import type { Level } from "../types.js";

/** One normalized market-data event. Short keys keep files small. */
export type Tick =
  | { k: "book"; t: number; et?: number; v: string; s: string; b: Level[]; a: Level[] } // top-N levels, best first
  | { k: "bbo"; t: number; et?: number; v: string; s: string; b: Level[]; a: Level[] } // 1 level each side
  | { k: "trade"; t: number; et?: number; v: string; s: string; px: number; sz: number; side: "buy" | "sell" } // aggressor side
  | { k: "gap"; t: number; v: string; s: string; from: number; to: number; reason: string }; // recorder was blind in [from, to]

export interface FeedStats { msgs: number; ticks: number; reconnects: number; gapMs: number; lastMsg: number; connected: boolean }
