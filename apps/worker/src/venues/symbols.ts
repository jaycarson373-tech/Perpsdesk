/**
 * Venue tickers -> one normalized base symbol, plus the contract multiplier.
 *   "kPEPE" (Hyperliquid) -> PEPE x1000   "1000BONK" -> BONK x1000
 *   "SOL-USD" (Extended)  -> SOL          "SOL-USD-PERP" (Paradex) -> SOL   "SOL_USDC_PERP" (Backpack) -> SOL
 * Prices quoted per contract are divided by `scale` and sizes multiplied by it, so every venue is per 1 unit of the base.
 */
/** Bases that venues list in 1000x units with an UPPERCASE "K" prefix (Arcus "KBONK"). A lowercase "k" (Hyperliquid
 * "kPEPE", Phoenix "kBONK") always means x1000; an uppercase K only for these, so KAITO / KAS / KMNO stay themselves. */
const K_BASES = new Set(["BONK", "PEPE", "SHIB", "FLOKI", "LUNC", "NEIRO", "DOGS", "SATS", "CAT", "TOSHI", "XEC", "RATS", "BTT", "MOG", "CHEEMS", "WHY", "X"]);

/** Same underlying, different ticker. Checked live 2026-12-10 against prices on every venue. NOT aliased on purpose:
 * SPX (the SPX6900 token, not the S&P), GAS (NEO gas), PAXG / XAUT (gold tokens, not the XAU contract), SKHY (a
 * different listing from SKHYNIX). Same ticker, different price (2026-12-10): Ondo PURR (7.2) vs Hyperliquid PURR (0.059),
 * Nado SNDK (682) vs ~85 everywhere else. The price-gap guard still refuses any pair whose prices disagree. */
const ALIASES: Record<string, string> = {
  XNG: "NATGAS", NG: "NATGAS", GOLD: "XAU", SILVER: "XAG", CL: "WTI", USOIL: "WTI", BRENT: "BRENTOIL",
  PLATINUM: "XPT", COPPER: "XCU", SKHX: "SKHYNIX", SMSN: "SAMSUNG",
  // Checked live 2026-12-10 22:05 UTC: Popdex BZ 88.09 vs trade.xyz BRENTOIL 87.97 / Lighter RH 87.95 / Ondo BRENT 87.92;
  // Ondo US500 7033.6, Popdex US500 7038.2 vs trade.xyz SP500 7033.3; Ondo US100 25909, Popdex TECH100 25937 vs
  // trade.xyz XYZ100 (its Nasdaq-100 perp) 25919.
  BZ: "BRENTOIL", US500: "SP500", US100: "XYZ100", TECH100: "XYZ100",
};

export function normalizeSymbol(raw: string): { symbol: string; scale: number } {
  const lowerK = /^k[A-Z0-9]/.test(raw);
  let s = raw.toUpperCase().replace(/[-_]?(USD[TC1]?)?[-_]?PERP$/, "").replace(/[-_/]?USD[TC1]?$/, "");
  let scale = 1;
  const m = s.match(/^(1000000|100000|10000|1000|K)(.+)$/);
  if (m && m[2].length >= 2 && (m[1] !== "K" || lowerK || K_BASES.has(m[2]))) {
    scale = m[1] === "K" ? 1000 : Number(m[1]);
    s = m[2];
  }
  return { symbol: ALIASES[s] ?? s, scale };
}

/** Remembers normalized -> raw ticker per venue so fetchBook can call the venue with its own name. */
export class SymbolMap {
  private m = new Map<string, { raw: string; scale: number }>();
  /** `apiName` is what the venue's API takes when it differs from the ticker we normalize (trade.xyz "xyz:NATGAS"). */
  add(raw: string, apiName = raw) { const r = normalizeSymbol(raw); this.m.set(r.symbol, { raw: apiName, scale: r.scale }); return r; }
  get(symbol: string) { return this.m.get(symbol) ?? { raw: symbol, scale: 1 }; }
}
