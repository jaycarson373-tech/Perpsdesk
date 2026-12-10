/**
 * Venue tickers -> one normalized base symbol, plus the contract multiplier.
 *   "kPEPE" (Hyperliquid) -> PEPE x1000   "1000BONK" -> BONK x1000
 *   "SOL-USD" (Extended)  -> SOL          "SOL-USD-PERP" (Paradex) -> SOL   "SOL_USDC_PERP" (Backpack) -> SOL
 * Prices quoted per contract are divided by `scale` and sizes multiplied by it, so every venue is per 1 unit of the base.
 */
/** Bases that venues list in 1000x units with an UPPERCASE "K" prefix (Arcus "KBONK"). A lowercase "k" (Hyperliquid
 * "kPEPE", Phoenix "kBONK") always means x1000; an uppercase K only for these, so KAITO / KAS / KMNO stay themselves. */
const K_BASES = new Set(["BONK", "PEPE", "SHIB", "FLOKI", "LUNC", "NEIRO", "DOGS", "SATS", "CAT", "TOSHI", "XEC", "RATS", "BTT", "MOG", "CHEEMS", "WHY", "X"]);

export function normalizeSymbol(raw: string): { symbol: string; scale: number } {
  const lowerK = /^k[A-Z0-9]/.test(raw);
  let s = raw.toUpperCase().replace(/[-_]?(USD[TC1]?)?[-_]?PERP$/, "").replace(/[-_/]?USD[TC1]?$/, "");
  let scale = 1;
  const m = s.match(/^(1000000|100000|10000|1000|K)(.+)$/);
  if (m && m[2].length >= 2 && (m[1] !== "K" || lowerK || K_BASES.has(m[2]))) {
    scale = m[1] === "K" ? 1000 : Number(m[1]);
    s = m[2];
  }
  return { symbol: s, scale };
}

/** Remembers normalized -> raw ticker per venue so fetchBook can call the venue with its own name. */
export class SymbolMap {
  private m = new Map<string, { raw: string; scale: number }>();
  add(raw: string) { const r = normalizeSymbol(raw); this.m.set(r.symbol, { raw, scale: r.scale }); return r; }
  get(symbol: string) { return this.m.get(symbol) ?? { raw: symbol, scale: 1 }; }
}
