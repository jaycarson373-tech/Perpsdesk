/**
 * FSVZO (Fourier Smoothed Volume Zone Oscillator): exact port of perpbot/perpbot/fsvzo.py, which carries the math over
 * unchanged from the FSVO repo. Checked against Jay's TradingView chart (BTCUSDT.P 3m, 2026-12-08): the code hits the
 * chart's -49.4 green-dot value to the decimal. Parity with the Python is pinned by test/fsvzo.parity.test.ts.
 *
 * Pipeline: rolling Fourier low-pass of close (window 32, keep 4 harmonics) -> VZO(14) on the smoothed close ->
 * EMA(3). States: strong_bull / bull / bear / strong_bear / overbought (>= 40) / oversold (<= -40), and neutral when
 * the Ehlers white-noise ratio of the smoothed close is under the gate (0.25).
 */
export const TREND_ZONE = 15;
export const OB_OS = 40;
export const EXTREME = 60;

export interface FsvzoParams { length: number; fourierWindow: number; harmonics: number; smooth: number; noiseGate: number }
export const DEFAULT_PARAMS: FsvzoParams = { length: 14, fourierWindow: 32, harmonics: 4, smooth: 3, noiseGate: 0.25 };

export type FsvzoState = "strong_bull" | "bull" | "bear" | "strong_bear" | "overbought" | "oversold" | "neutral";
export interface Candle { open: number; high: number; low: number; close: number; volume: number; t?: number }
export interface FsvzoRow { fsvzo: number; rising: boolean; noiseRatio: number; gated: boolean; state: FsvzoState }

/** pandas ewm(span, adjust=False).mean(): starts at the first non-NaN value; a NaN input repeats the last output. */
export function ema(xs: number[], span: number): number[] {
  const a = 2 / (span + 1);
  const out = new Array<number>(xs.length);
  let prev = NaN;
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i];
    if (Number.isNaN(x)) { out[i] = prev; continue; }
    prev = Number.isNaN(prev) ? x : a * x + (1 - a) * prev;
    out[i] = prev;
  }
  return out;
}

/** Rolling low-pass: keep DFT bins 0..harmonics of the last `window` values, rebuild the newest point (numpy irfft). */
export function fourierSmooth(xs: number[], window = 32, harmonics = 4): number[] {
  const out = new Array<number>(xs.length).fill(NaN);
  if (xs.length < window) return out;
  const N = window;
  const cos: number[][] = [], sin: number[][] = [];
  for (let k = 0; k <= harmonics; k++) {
    cos.push(Array.from({ length: N }, (_, j) => Math.cos((2 * Math.PI * k * j) / N)));
    sin.push(Array.from({ length: N }, (_, j) => Math.sin((2 * Math.PI * k * j) / N)));
  }
  const last = N - 1;
  for (let i = N - 1; i < xs.length; i++) {
    const off = i - N + 1;
    let val = 0;
    for (let k = 0; k <= harmonics; k++) {
      let re = 0, im = 0;
      for (let j = 0; j < N; j++) { const v = xs[off + j]; re += v * cos[k][j]; im -= v * sin[k][j]; }
      if (k === 0) { val += re; continue; }
      // Re(X_k * e^{+2*pi*i*k*n/N}) at n = N-1, doubled for the conjugate bin (k < N/2).
      const c = Math.cos((2 * Math.PI * k * last) / N), s = Math.sin((2 * Math.PI * k * last) / N);
      val += (k * 2 === N ? 1 : 2) * (re * c - im * s);
    }
    out[i] = val / N;
  }
  return out;
}

/** Ehlers white-noise ratio in [-1, 1]; mirrors the Python loop, including how NaN flows through max(). */
export function ehlersWhiteNoiseRatio(xs: number[], decay = 0.991): number[] {
  const n = xs.length;
  const wn = new Array<number>(n).fill(0);
  for (let i = 2; i < n; i++) wn[i] = (xs[i] - xs[i - 2]) / 2;
  const out = new Array<number>(n).fill(0);
  let peak = 1e-12;
  for (let i = 0; i < n; i++) {
    const a = Math.abs(wn[i]), b = peak * decay;
    peak = b > a ? b : a; // Python max(a, b) returns a unless b > a
    out[i] = wn[i] / peak;
  }
  return out;
}

/** Volume Zone Oscillator: 100 * EMA(sign(dclose) * volume) / EMA(volume). */
export function vzo(close: number[], volume: number[], length = 14): number[] {
  const signed = close.map((c, i) => {
    const d = i === 0 ? 0 : c - close[i - 1];
    const dd = Number.isNaN(d) ? 0 : d;
    return Math.sign(dd) * volume[i];
  });
  const vp = ema(signed, length);
  const tv = ema(volume, length);
  return vp.map((v, i) => (tv[i] === 0 ? NaN : (100 * v) / tv[i]));
}

export function classify(osc: number, rising: boolean, gated: boolean): FsvzoState {
  if (Number.isNaN(osc)) return "neutral";
  if (gated) return "neutral";
  if (osc <= -OB_OS) return "oversold";
  if (osc >= OB_OS) return "overbought";
  if (rising) return osc > TREND_ZONE ? "strong_bull" : "bull";
  return osc < -TREND_ZONE ? "strong_bear" : "bear";
}

export function fsvzo(candles: Candle[], p: FsvzoParams = DEFAULT_PARAMS): FsvzoRow[] {
  const close = candles.map((c) => c.close);
  const volume = candles.map((c) => c.volume);
  const sm = fourierSmooth(close, p.fourierWindow, p.harmonics);
  const osc = ema(vzo(sm, volume, p.length), p.smooth);
  const noise = ehlersWhiteNoiseRatio(sm);
  return osc.map((o, i) => {
    const d = i === 0 ? NaN : o - osc[i - 1];
    const rising = d > 0; // NaN -> false, like pandas
    const gated = Math.abs(noise[i]) < p.noiseGate; // NaN -> false
    return { fsvzo: o, rising, noiseRatio: noise[i], gated, state: classify(o, rising, gated) };
  });
}

/** perpbot DOT map: green = strong_bull/bull/oversold, red = strong_bear/bear/overbought, grey = neutral. */
export const DOT: Record<FsvzoState, "green" | "red" | "grey"> = {
  strong_bull: "green", bull: "green", oversold: "green", strong_bear: "red", bear: "red", overbought: "red", neutral: "grey",
};
