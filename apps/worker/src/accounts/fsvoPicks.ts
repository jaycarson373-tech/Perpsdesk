/**
 * The 50 FSVO setups the 100-account grid runs, picked from the 2026-12-11 sweep (cli/fsvoSweep.ts, 6480 setups x
 * BTC/ETH/SOL/HYPE/XRP/DOGE on Hyperliquid candles; docs/results/fsvo_sweep2_2026-12-11_*.md). Generated, then frozen
 * so a paper run is reproducible. bt = backtest unlevered return per 30 days (test = last 40% of history, train =
 * first 60%) at maker cost (1.5bp/side) and taker cost (4bp/side).
 *  - robust: made money in both halves at maker cost (max 5 per timeframe, ranked by the weaker half);
 *  - control: the exact FSVO (dot, length 14, 4 harmonics, no filter) on every timeframe, the baseline to beat;
 *  - trend gate: trade the entry timeframe only while the trend timeframe agrees (e.g. 5m while 15m is green);
 *  - best of its timeframe: fills the rest so every timeframe from 1m to 4h is forward-tested.
 */
export interface FsvoPick {
  tf: string; htf?: string; colour: "dot" | "line"; length: number; harmonics: number; stopPct?: number; confirm: number; longOnly: boolean;
  why: string; bt: { testMaker: number; trainMaker: number; testTaker: number | null };
}

export const FSVO_PICKS: FsvoPick[] = [
  { tf: "5m", htf: "2h", colour: "dot", length: 21, harmonics: 6, confirm: 2, longOnly: false, why: "robust", bt: { testMaker: 0.0953, trainMaker: 0.0837, testTaker: -0.0109 } },
  { tf: "5m", htf: "4h", colour: "line", length: 14, harmonics: 4, stopPct: 1, confirm: 2, longOnly: false, why: "robust", bt: { testMaker: 0.1883, trainMaker: 0.0744, testTaker: -0.2037 } },
  { tf: "3h", colour: "line", length: 10, harmonics: 4, confirm: 2, longOnly: false, why: "robust", bt: { testMaker: 0.0634, trainMaker: 0.0639, testTaker: 0.0419 } },
  { tf: "3h", htf: "4h", colour: "line", length: 21, harmonics: 6, confirm: 2, longOnly: false, why: "robust", bt: { testMaker: 0.0575, trainMaker: 0.0577, testTaker: 0.0426 } },
  { tf: "3h", colour: "line", length: 14, harmonics: 4, confirm: 2, longOnly: false, why: "robust", bt: { testMaker: 0.0571, trainMaker: 0.0812, testTaker: 0.0361 } },
  { tf: "3h", colour: "line", length: 21, harmonics: 4, confirm: 2, longOnly: false, why: "robust", bt: { testMaker: 0.0559, trainMaker: 0.0786, testTaker: 0.0354 } },
  { tf: "3h", htf: "4h", colour: "line", length: 14, harmonics: 6, confirm: 2, longOnly: false, why: "robust", bt: { testMaker: 0.054, trainMaker: 0.0657, testTaker: 0.0385 } },
  { tf: "4h", colour: "line", length: 21, harmonics: 6, confirm: 2, longOnly: false, why: "robust", bt: { testMaker: 0.0416, trainMaker: 0.0477, testTaker: 0.0257 } },
  { tf: "4h", colour: "line", length: 14, harmonics: 6, confirm: 2, longOnly: false, why: "robust", bt: { testMaker: 0.0331, trainMaker: 0.0363, testTaker: 0.0162 } },
  { tf: "4h", colour: "line", length: 14, harmonics: 4, confirm: 1, longOnly: true, why: "robust", bt: { testMaker: 0.0299, trainMaker: 0.0319, testTaker: 0.019 } },
  { tf: "5m", htf: "4h", colour: "dot", length: 21, harmonics: 6, confirm: 2, longOnly: true, why: "robust", bt: { testMaker: 0.1409, trainMaker: 0.0299, testTaker: 0.0759 } },
  { tf: "4h", colour: "line", length: 21, harmonics: 4, confirm: 1, longOnly: true, why: "robust", bt: { testMaker: 0.0295, trainMaker: 0.0348, testTaker: 0.0188 } },
  { tf: "5m", htf: "4h", colour: "line", length: 10, harmonics: 4, stopPct: 1, confirm: 2, longOnly: false, why: "robust", bt: { testMaker: 0.1967, trainMaker: 0.0286, testTaker: -0.2121 } },
  { tf: "4h", colour: "line", length: 10, harmonics: 4, confirm: 1, longOnly: true, why: "robust", bt: { testMaker: 0.0264, trainMaker: 0.0283, testTaker: 0.0152 } },
  { tf: "2h", htf: "4h", colour: "line", length: 21, harmonics: 4, confirm: 1, longOnly: false, why: "robust", bt: { testMaker: 0.0531, trainMaker: 0.0261, testTaker: 0.021 } },
  { tf: "30m", htf: "1h", colour: "dot", length: 21, harmonics: 4, confirm: 2, longOnly: true, why: "robust", bt: { testMaker: 0.0445, trainMaker: 0.0256, testTaker: 0.0252 } },
  { tf: "2h", htf: "4h", colour: "line", length: 14, harmonics: 4, confirm: 1, longOnly: false, why: "robust", bt: { testMaker: 0.0532, trainMaker: 0.0244, testTaker: 0.0207 } },
  { tf: "5m", htf: "2h", colour: "dot", length: 21, harmonics: 6, stopPct: 1, confirm: 2, longOnly: false, why: "robust", bt: { testMaker: 0.1013, trainMaker: 0.023, testTaker: -0.0063 } },
  { tf: "30m", htf: "1h", colour: "dot", length: 10, harmonics: 4, stopPct: 1, confirm: 2, longOnly: false, why: "robust", bt: { testMaker: 0.029, trainMaker: 0.022, testTaker: -0.0014 } },
  { tf: "30m", htf: "1h", colour: "dot", length: 21, harmonics: 4, confirm: 2, longOnly: false, why: "robust", bt: { testMaker: 0.046, trainMaker: 0.0211, testTaker: 0.0145 } },
  { tf: "30m", htf: "1h", colour: "dot", length: 21, harmonics: 4, stopPct: 2, confirm: 2, longOnly: true, why: "robust", bt: { testMaker: 0.0458, trainMaker: 0.021, testTaker: 0.0261 } },
  { tf: "15m", htf: "2h", colour: "dot", length: 21, harmonics: 4, confirm: 2, longOnly: false, why: "robust", bt: { testMaker: 0.1133, trainMaker: 0.0182, testTaker: 0.0749 } },
  { tf: "2h", htf: "4h", colour: "line", length: 10, harmonics: 4, confirm: 1, longOnly: false, why: "robust", bt: { testMaker: 0.0476, trainMaker: 0.0171, testTaker: 0.0145 } },
  { tf: "30m", htf: "1h", colour: "dot", length: 14, harmonics: 4, confirm: 2, longOnly: false, why: "robust", bt: { testMaker: 0.0184, trainMaker: 0.0171, testTaker: -0.0119 } },
  { tf: "15m", htf: "2h", colour: "line", length: 10, harmonics: 4, stopPct: 1, confirm: 2, longOnly: false, why: "robust", bt: { testMaker: 0.0862, trainMaker: 0.0118, testTaker: -0.0557 } },
  { tf: "2h", htf: "4h", colour: "line", length: 21, harmonics: 4, stopPct: 2, confirm: 1, longOnly: false, why: "robust", bt: { testMaker: 0.0576, trainMaker: 0.01, testTaker: 0.0255 } },
  { tf: "2h", htf: "4h", colour: "line", length: 21, harmonics: 4, stopPct: 2, confirm: 2, longOnly: false, why: "robust", bt: { testMaker: 0.0643, trainMaker: 0.0099, testTaker: 0.0419 } },
  { tf: "15m", htf: "2h", colour: "dot", length: 21, harmonics: 6, confirm: 2, longOnly: false, why: "robust", bt: { testMaker: 0.0234, trainMaker: 0.0081, testTaker: -0.007 } },
  { tf: "1h", htf: "2h", colour: "dot", length: 10, harmonics: 6, confirm: 2, longOnly: false, why: "robust", bt: { testMaker: 0.0427, trainMaker: 0.0052, testTaker: 0.0281 } },
  { tf: "15m", htf: "2h", colour: "dot", length: 21, harmonics: 4, stopPct: 1, confirm: 2, longOnly: false, why: "robust", bt: { testMaker: 0.0586, trainMaker: 0.0043, testTaker: 0.0194 } },
  { tf: "1h", htf: "2h", colour: "dot", length: 21, harmonics: 6, confirm: 1, longOnly: true, why: "robust", bt: { testMaker: 0.0079, trainMaker: 0.0012, testTaker: -0.0118 } },
  { tf: "1h", htf: "3h", colour: "dot", length: 21, harmonics: 6, confirm: 2, longOnly: false, why: "robust", bt: { testMaker: 0.001, trainMaker: 0.0035, testTaker: -0.0125 } },
  { tf: "1m", colour: "dot", length: 14, harmonics: 4, confirm: 1, longOnly: false, why: "control: exact FSVO", bt: { testMaker: -3.1612, trainMaker: -3.2633, testTaker: -8.0717 } },
  { tf: "3m", colour: "dot", length: 14, harmonics: 4, confirm: 1, longOnly: false, why: "control: exact FSVO", bt: { testMaker: -1.1676, trainMaker: -1.0595, testTaker: -2.7487 } },
  { tf: "5m", colour: "dot", length: 14, harmonics: 4, confirm: 1, longOnly: false, why: "control: exact FSVO", bt: { testMaker: -0.3393, trainMaker: -0.9309, testTaker: -1.2596 } },
  { tf: "15m", colour: "dot", length: 14, harmonics: 4, confirm: 1, longOnly: false, why: "control: exact FSVO", bt: { testMaker: 0.0381, trainMaker: -0.1936, testTaker: -0.2535 } },
  { tf: "30m", colour: "dot", length: 14, harmonics: 4, confirm: 1, longOnly: false, why: "control: exact FSVO", bt: { testMaker: -0.0721, trainMaker: -0.0554, testTaker: -0.2162 } },
  { tf: "1h", colour: "dot", length: 14, harmonics: 4, confirm: 1, longOnly: false, why: "control: exact FSVO", bt: { testMaker: -0.0883, trainMaker: -0.1128, testTaker: -0.1636 } },
  { tf: "2h", colour: "dot", length: 14, harmonics: 4, confirm: 1, longOnly: false, why: "control: exact FSVO", bt: { testMaker: -0.0216, trainMaker: -0.0534, testTaker: -0.0609 } },
  { tf: "3h", colour: "dot", length: 14, harmonics: 4, confirm: 1, longOnly: false, why: "control: exact FSVO", bt: { testMaker: -0.0348, trainMaker: -0.0563, testTaker: -0.0599 } },
  { tf: "4h", colour: "dot", length: 14, harmonics: 4, confirm: 1, longOnly: false, why: "control: exact FSVO", bt: { testMaker: -0.0021, trainMaker: -0.0575, testTaker: -0.0216 } },
  { tf: "5m", htf: "15m", colour: "dot", length: 14, harmonics: 6, confirm: 2, longOnly: false, why: "trend gate: trade 5m while 15m agrees", bt: { testMaker: 0.1213, trainMaker: -0.0615, testTaker: -0.0176 } },
  { tf: "1m", htf: "15m", colour: "dot", length: 10, harmonics: 6, confirm: 2, longOnly: true, why: "trend gate: trade 1m while 15m agrees", bt: { testMaker: -0.0479, trainMaker: -0.1928, testTaker: -0.5181 } },
  { tf: "3m", htf: "15m", colour: "dot", length: 21, harmonics: 4, confirm: 2, longOnly: true, why: "trend gate: trade 3m while 15m agrees", bt: { testMaker: 0.0069, trainMaker: -0.02, testTaker: -0.1248 } },
  { tf: "15m", htf: "1h", colour: "line", length: 21, harmonics: 4, stopPct: 1, confirm: 1, longOnly: false, why: "trend gate: trade 15m while 1h agrees", bt: { testMaker: 0.1097, trainMaker: -0.1181, testTaker: -0.0967 } },
  { tf: "5m", htf: "1h", colour: "dot", length: 14, harmonics: 6, stopPct: 1, confirm: 2, longOnly: true, why: "trend gate: trade 5m while 1h agrees", bt: { testMaker: 0.0509, trainMaker: -0.0913, testTaker: -0.0057 } },
  { tf: "1m", htf: "3h", colour: "dot", length: 14, harmonics: 6, confirm: 2, longOnly: true, why: "best of its timeframe", bt: { testMaker: 0.0649, trainMaker: -0.3697, testTaker: -0.0324 } },
  { tf: "3m", htf: "30m", colour: "dot", length: 10, harmonics: 6, stopPct: 1, confirm: 2, longOnly: true, why: "best of its timeframe", bt: { testMaker: 0.0554, trainMaker: -0.0957, testTaker: -0.06 } },
  { tf: "5m", htf: "4h", colour: "line", length: 10, harmonics: 4, stopPct: 2, confirm: 1, longOnly: false, why: "best of its timeframe", bt: { testMaker: 0.4561, trainMaker: -0.2312, testTaker: -0.0824 } },
  { tf: "15m", htf: "4h", colour: "line", length: 21, harmonics: 4, stopPct: 2, confirm: 1, longOnly: false, why: "best of its timeframe", bt: { testMaker: 0.2757, trainMaker: -0.1018, testTaker: 0.0981 } },
];
