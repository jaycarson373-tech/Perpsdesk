import type { Account } from "../accounts/accounts.js";
import { CONFIG, VENUES } from "../config.js";
import type { DeskSettings, Mode } from "./schema.js";

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** Defaults = the env-seeded CONFIG/VENUES as they were at boot, before any saved settings were applied. */
export const DEFAULT_SETTINGS: DeskSettings = clone({
  risk: { ...CONFIG.risk },
  fundingArb: { ...CONFIG.fundingArb },
  spreadArb: { ...CONFIG.spreadArb },
  marketMaking: { ...CONFIG.marketMaking },
  points: { ...CONFIG.points },
  fsvo: { symbols: [...CONFIG.fsvo.symbols], staleBars: CONFIG.fsvo.staleBars, source: CONFIG.fsvo.source, colour: CONFIG.fsvo.colour },
  desk: { ...CONFIG.desk },
  optimizer: { ...CONFIG.optimizer },
  venues: Object.fromEntries(
    Object.values(VENUES).map((v) => [v.id, { enabled: v.enabled, liveEnabled: false, maxAccounts: v.maxAccountsConfirmed, takerFee: v.takerFee, makerFee: v.makerFee }]),
  ),
  accounts: {},
});

/**
 * Pushes settings into the live CONFIG / VENUES objects every module already reads, so a change on the
 * Settings page takes effect on the next tick. Venues that exist in code but not in the settings keep their defaults.
 */
export function applySettings(s: DeskSettings) {
  Object.assign(CONFIG.risk, s.risk);
  Object.assign(CONFIG.fundingArb, s.fundingArb);
  Object.assign(CONFIG.spreadArb, s.spreadArb);
  Object.assign(CONFIG.marketMaking, s.marketMaking);
  Object.assign(CONFIG.points, { ...s.points, farmVenues: [...s.points.farmVenues] });
  CONFIG.fsvo.symbols = [...s.fsvo.symbols];
  CONFIG.fsvo.staleBars = s.fsvo.staleBars;
  CONFIG.fsvo.source = s.fsvo.source;
  CONFIG.fsvo.colour = s.fsvo.colour;
  Object.assign(CONFIG.desk, s.desk);
  Object.assign(CONFIG.optimizer, s.optimizer);
  for (const [id, v] of Object.entries(s.venues)) {
    const cur = VENUES[id];
    if (!cur) continue; // a venue removed from code: keep the setting, ignore it
    cur.enabled = v.enabled;
    cur.liveEnabled = v.liveEnabled;
    cur.maxAccountsConfirmed = v.maxAccounts;
    cur.takerFee = v.takerFee;
    cur.makerFee = v.makerFee;
  }
}

/** Merges per-account overrides from Settings onto accounts.json rows. Leverage is clamped to the risk cap. */
export function applyOverrides(accts: Account[], s: DeskSettings): Account[] {
  return accts.map((a) => {
    const o = s.accounts[a.id] ?? {};
    const variant = { ...a.variant };
    if (o.sizeUsd !== undefined) variant.sizeUsd = o.sizeUsd;
    if (o.leverage !== undefined) variant.leverage = o.leverage;
    if (o.timeframe !== undefined) variant.timeframe = o.timeframe;
    if (o.orderStyle !== undefined) variant.orderStyle = o.orderStyle;
    if (o.note !== undefined) variant.note = o.note;
    variant.leverage = Math.min(variant.leverage, s.risk.maxLeverage);
    return { ...a, strategy: o.strategy ?? a.strategy, enabled: o.enabled ?? a.enabled, mode: o.mode ?? a.mode ?? "paper", variant };
  });
}

export interface EffectiveMode {
  /** What the account asked for in Settings. */
  requested: Mode;
  /** Where its orders actually go right now. */
  effective: "off" | "paper";
  /** Why effective differs from requested (empty when they match). */
  reason?: string;
}

/**
 * The mode ladder: off -> paper -> testnet -> live. Live needs all five gates:
 * LIVE_TRADING=true, DRY_RUN=false, the venue live-enabled in Settings, the account set to live,
 * and the typed confirmation (enforced when the setting is saved). No signers exist yet, so testnet
 * and live accounts still execute on paper and say why.
 */
export function effectiveMode(requested: Mode, venue: string): EffectiveMode {
  if (requested === "off") return { requested, effective: "off" };
  if (requested === "paper") return { requested, effective: "paper" };
  if (requested === "testnet") return { requested, effective: "paper", reason: "testnet execution arrives in milestone 5; running on paper" };
  const missing: string[] = [];
  if (!CONFIG.liveTrading) missing.push("LIVE_TRADING=true");
  if (CONFIG.dryRun) missing.push("DRY_RUN=false");
  if (!VENUES[venue]?.liveEnabled) missing.push(`${venue} live-enabled in Settings`);
  if (missing.length) return { requested, effective: "paper", reason: `live gates closed: needs ${missing.join(", ")}` };
  return { requested, effective: "paper", reason: `no live signer for ${venue} yet (milestone 6); running on paper` };
}
