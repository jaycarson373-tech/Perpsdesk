/**
 * Is the underlying of a real-world-asset perp trading right now?
 *
 * Perps on stocks / commodities / FX trade 24/7, but their oracle only moves while the real market is open. Off-hours,
 * funding follows a thin book's premium against a stale price, some venues freeze the market (Extended equities all
 * weekend, Variational "swap" markets 48.8h), and the open can gap through a leg's margin. So new funding-arb pairs
 * on RWA symbols are only opened while the underlying session is open. Held pairs are not force-closed.
 *
 * Crypto is always open. A symbol counts as RWA if it is in the static lists below or listed on an RWA venue
 * (trade.xyz) — the caller passes that set.
 */
type Session = "us" | "krx" | "jp" | "hk" | "in" | "futures" | "fx" | "preipo";

const BY_SYMBOL: Record<string, Session> = {};
const add = (s: Session, syms: string) => { for (const x of syms.split(/\s+/).filter(Boolean)) BY_SYMBOL[x] = s; };
// CME-style futures and indices: Sun 18:00 to Fri 17:00 New York.
add("futures", "NATGAS WTI BRENTOIL XAU XAG XPT XCU PALLADIUM URANIUM ALUMINIUM CORN WHEAT TTF HO SP500 XYZ100 VIX DXY VOL");
add("fx", "EUR JPY GBP KRW USDJPY EURUSD");
add("krx", "SKHYNIX SAMSUNG HYUNDAI KR200 KOSPI EWY KORU");
add("jp", "SOFTBANK JP225 KIOXIA ADVANTEST IBIDEN");
add("hk", "TENCENT CATL INNOLIGHT AMEC CAMBRICON GIGADEV");
add("in", "RELIANCE JIO NIFTY");
// Private companies: the "oracle" is a marked or IPO-implied price with no live market at all.
add("preipo", "ZHIPU MINIMAX UNITREE SHEIN YMTC CXMT ANT OURA SPCX");

/** Static RWA symbols that aren't on trade.xyz under these names but are on other venues. */
export const STATIC_RWA = new Set([...Object.keys(BY_SYMBOL), "NVDA", "TSLA", "AAPL", "MSFT", "GOOGL", "AMZN", "META", "COIN", "HOOD", "MSTR", "CRCL", "PLTR", "AMD", "INTC", "NFLX", "ORCL", "MU", "TSM", "SPY", "QQQ"]);

const local = (now: number, tz: string) => {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(new Date(now));
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return { day: get("weekday"), min: Number(get("hour")) * 60 + Number(get("minute")) };
};
const weekday = (d: string) => d !== "Sat" && d !== "Sun";
const within = (min: number, from: string, to: string) => {
  const f = (s: string) => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };
  return min >= f(from) && min < f(to);
};

export function sessionOf(symbol: string, rwa: ReadonlySet<string>): Session | "crypto" {
  if (BY_SYMBOL[symbol]) return BY_SYMBOL[symbol];
  return rwa.has(symbol) || STATIC_RWA.has(symbol) ? "us" : "crypto";
}

/** true = underlying trading now (or crypto). */
export function underlyingOpen(symbol: string, rwa: ReadonlySet<string>, now = Date.now()): boolean {
  const s = sessionOf(symbol, rwa);
  switch (s) {
    case "crypto": return true;
    case "preipo": return false;
    case "us": { const t = local(now, "America/New_York"); return weekday(t.day) && within(t.min, "09:30", "16:00"); }
    case "krx": { const t = local(now, "Asia/Seoul"); return weekday(t.day) && within(t.min, "09:00", "15:30"); }
    case "jp": { const t = local(now, "Asia/Tokyo"); return weekday(t.day) && (within(t.min, "09:00", "11:30") || within(t.min, "12:30", "15:30")); }
    case "hk": { const t = local(now, "Asia/Hong_Kong"); return weekday(t.day) && (within(t.min, "09:30", "12:00") || within(t.min, "13:00", "16:00")); }
    case "in": { const t = local(now, "Asia/Kolkata"); return weekday(t.day) && within(t.min, "09:15", "15:30"); }
    case "futures":
    case "fx": {
      // Sun 18:00 -> Fri 17:00 New York, minus the daily 17:00-18:00 maintenance hour.
      const t = local(now, "America/New_York");
      if (t.day === "Sat") return false;
      if (t.day === "Sun") return t.min >= 18 * 60;
      if (t.day === "Fri") return t.min < 17 * 60;
      return !within(t.min, "17:00", "18:00");
    }
  }
}
