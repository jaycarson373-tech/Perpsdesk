/**
 * What each venue's points program rewards. Two kinds of entries:
 *  - verified: taken from the venue's docs on the date given;
 *  - guess: our hypothesis from how similar programs worked. Shown as a guess on the dashboard, and
 *    replaced by the fitted model (points.ts fitPointsModel) once enough weekly rows are logged.
 * Edit here as programs change; the Points page reads it from GET /api/points/rules.
 */
export type Driver = "volume" | "makerVolume" | "openInterestTime" | "pnl" | "activeDays" | "referrals" | "lowLiquidityMarkets" | "fees";

export interface VenuePointsRules {
  venue: string;
  program: string;
  status: "live" | "none" | "unknown";
  cadence?: string;
  drivers: { driver: Driver; weight: "primary" | "secondary"; evidence: "verified" | "guess"; note: string }[];
  caps: string[];
  boosts: { name: string; value: string; how: string }[];
  playbook: string[];
  source: string;
  verifiedAt?: string;
}

export const POINTS_RULES: VenuePointsRules[] = [
  {
    venue: "imperial",
    program: "Season 1 (since 2026-05-20)",
    status: "live",
    cadence: "weekly, week closes Sunday 00:00 UTC",
    drivers: [
      { driver: "volume", weight: "primary", evidence: "verified", note: "Your share of a fixed 15,000-point weekly trading pool = your eligible volume x your boosts, relative to everyone else's. Opens and closes both count." },
      { driver: "openInterestTime", weight: "primary", evidence: "verified", note: "Eligible volume is capped at 250x your average open interest, so churning without holding positions earns nothing extra." },
      { driver: "referrals", weight: "secondary", evidence: "verified", note: "Separate 5,000-point weekly referral pool, 5% (standard) or 10% (partner code) of referred volume; levels 2-3 pay 2% / 1% after you trade $10k yourself." },
    ],
    caps: [
      "Eligible volume <= 250 x average open interest (API: oiVolumeAllowance 250)",
      "Size closed within 10 minutes of opening earns nothing, on the open or the close (API: minHoldSecs 600; not in the docs)",
      "Trading pool is 13,200 from week 30 (15,000 minus the 1,800-pt Maelstrom pool)",
      "Probably max 3,000 trading points per wallet per week (inferred from one wallet paid exactly 3,000 vs ~10,800 implied)",
      "Boosts add up to 7.4x total (7.7x for founders), plus Legatus on top",
    ],
    boosts: [
      { name: "Season 1 trader", value: "+0.7x all season", how: "trade in Season 1" },
      { name: "Legatus (daily, not in docs)", value: "+0.25x to +10x next UTC day", how: "held volume = min(volume, 35.7 x day's avg net OI per ticker): $250k -> +0.25x, $1M -> +1x, $10M -> +10x; halves if not kept up" },
      { name: "Maelstrom pool", value: "1,800 pts/week", how: "volume, long daily streaks and big PnL swings (first paid week 30)" },
      { name: "Rank", value: "+0.05x to +1.0x", how: "season points: Plebeian 100 ... Emperor 50,000" },
      { name: "Daily streak", value: "+0.02x/day, max +0.6x", how: "$100+ volume every UTC day" },
      { name: "Weekly streak", value: "+0.1x/week, max +0.6x", how: "$1,000+ volume every week" },
      { name: "Losing week", value: "+0.1x to +0.5x", how: "close the week with a realized loss (scaled by loss / volume)" },
      { name: "Telegram / X link", value: "+0.5x for 7 days each", how: "first-time link" },
      { name: "Referred", value: "+0.25x (7d) or +0.5x (30d partner)", how: "sign up with a code" },
    ],
    playbook: [
      "Hold a hedged position nearly all the time and roll it no faster than 35.7x OI per day (hold >= ~81 min back-to-back); churn above 250x OI is wasted fees.",
      "Never close inside 10 minutes: that size earns nothing on the open or the close.",
      "Net OI counts per ticker: long SPY / short US500, QQQ vs US100, XAU vs PAXG all count as fully directional for Legatus.",
      "Payout per $1M volume is falling fast (about 2,000 pts early season, 168 in week 30): price points at today's rate.",
      "Over ~3,000 pts/week on one wallet, spread across more wallets.",
      "Hold positions: keep average OI >= weekly volume / 250 or the extra volume is wasted (scalping at 40x hits the cap fast).",
      "Never miss a UTC day: $100+ daily keeps the streak boost growing to +0.6x.",
      "Take every free boost first (TG, X, referral code): +1.5x before trading better.",
      "Fees are 1 bp in + 1 bp out, so a delta-neutral held position is the cheapest way to build eligible volume.",
    ],
    source: "https://docs.imperial.trade/imperial/points-and-referrals.md",
    verifiedAt: "2026-12-11",
  },
  {
    venue: "pacifica",
    program: "Points (pre-TGE) + Market Maker program",
    status: "live",
    cadence: "weekly; MM rewards every 14 days",
    drivers: [
      { driver: "makerVolume", weight: "primary", evidence: "verified", note: "MM program (apply: ops@pacifica.fi or Discord): zero maker fees, 12% of fees from MM counterparties + 2,000,000 points per period, scored on maker volume, pairs, spread, depth and uptime." },
      { driver: "volume", weight: "primary", evidence: "guess", note: "Retail points formula is not published; volume is the usual main driver." },
      { driver: "openInterestTime", weight: "secondary", evidence: "guess", note: "Many perp programs weight held OI; check with the fitted model once logged." },
    ],
    caps: [],
    boosts: [],
    playbook: [
      "Apply to the MM program: Wave Finance-style quoting earns fee-pool cash + MM points.",
      "Fees run 0.015% maker / 0.04% taker at tier 1, falling with 30-day volume; there is no maker rebate, so taker churn costs real money.",
      "Builder code: route your own apps' volume through it.",
    ],
    source: "https://docs.pacifica.fi/programs/market-maker-program.md",
    verifiedAt: "2026-12-08",
  },
  {
    venue: "variational",
    program: "Omni points (since 2025-12-17)",
    status: "live",
    cadence: "weekly, Fridays 00:00 UTC; ends no later than end of Q4 2026",
    drivers: [
      { driver: "volume", weight: "primary", evidence: "guess", note: "Docs say points use 'a variety of activity metrics' (not published). Omni charges no fees, so volume costs only spread and slippage." },
      { driver: "referrals", weight: "secondary", evidence: "verified", note: "1 point per 10 points your referrals earn." },
    ],
    caps: ["Points can be modified for inorganic behaviour"],
    boosts: [{ name: "Tier", value: "+0% (Iron) to +5% (Infinity)", how: "Omni tiers" }, { name: "Pre-launch trader", value: "+10%", how: "traded before launch" }],
    playbook: ["Consistent organic activity every week until the program ends.", "Every trade is against Variational's own liquidity provider (RFQ), so tight delta-neutral pairs cost only the quoted spread."],
    source: "https://docs.variational.io/omni/rewards/points.md",
    verifiedAt: "2026-12-10",
  },
  {
    venue: "real",
    program: "none announced",
    status: "none",
    drivers: [
      { driver: "volume", weight: "primary", evidence: "guess", note: "No program yet. Early volume is the usual retroactive driver, but ~96% of mainnet volume is REAL's own MMs (2026-12-10), so ask how MM-facing volume will count." },
      { driver: "lowLiquidityMarkets", weight: "secondary", evidence: "guess", note: "REAL sets per-market liquidity targets; quoting thin markets may count more if they reward liquidity. Unconfirmed." },
      { driver: "openInterestTime", weight: "secondary", evidence: "guess", note: "Holding OI is a common retroactive metric." },
    ],
    caps: [],
    boosts: [],
    playbook: ["Maker fees are 0% on mainnet beta; keep volume maker-side and test costs on the mainnet tape first (fsvo-lab lab/mm_sim.py).", "Bug reports and testnet comps are the paid channels right now."],
    source: "https://docs.real.xyz/trading/fees/",
    verifiedAt: "2026-12-10",
  },
  ...["lighter", "hyperliquid", "extended", "paradex", "backpack"].map((venue): VenuePointsRules => ({
    venue,
    program: "not researched yet",
    status: "unknown",
    drivers: [],
    caps: [],
    boosts: [],
    playbook: ["Log weekly points on the Points page; the fitted model will show what drives them."],
    source: "",
  })),
];

/** Imperial: how much of a week's volume counts, given average open interest. */
export function imperialEligibleVolume(volumeUsd: number, avgOpenInterestUsd: number, capMultiple = 250): { eligible: number; wasted: number; capBinding: boolean } {
  const cap = Math.max(0, avgOpenInterestUsd) * capMultiple;
  const eligible = Math.min(Math.max(0, volumeUsd), cap);
  return { eligible, wasted: Math.max(0, volumeUsd - eligible), capBinding: volumeUsd > cap };
}

/** Imperial boost multiplier: base 1x plus additive boosts, capped (7.4x, or 7.7x for founders). */
export function imperialMultiplier(boosts: number[], founder = false): number {
  return Math.min(1 + boosts.reduce((a, b) => a + b, 0), founder ? 7.7 : 7.4);
}

/** Per-account warnings the dashboard shows next to the rules. */
export function pointsAdvice(accounts: { id: string; venue: string; volumeUsd: number; notionalUsd: number }[]): { accountId: string; venue: string; message: string }[] {
  const out: { accountId: string; venue: string; message: string }[] = [];
  for (const a of accounts) {
    if (a.venue === "imperial" && a.volumeUsd > 0) {
      const r = imperialEligibleVolume(a.volumeUsd, a.notionalUsd);
      if (r.capBinding) out.push({ accountId: a.id, venue: a.venue, message: `Only $${Math.round(r.eligible)} of $${Math.round(a.volumeUsd)} volume counts (250x the $${Math.round(a.notionalUsd)} held). Hold more OI or trade less.` });
    }
  }
  return out;
}
