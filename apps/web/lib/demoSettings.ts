import "server-only";
import type { ChangeLogEntry, DeskSettings, FieldDesc, PresetInfo, SettingsChange, SettingsResponse } from "./types";

/**
 * In-memory stand-in for the worker's settings store (apps/worker/src/settings/*) so the Settings page works in demo mode.
 * Same defaults, fields, presets, live confirmation and revert semantics; resets on cold start. Keep in sync by hand.
 */

const CONFIRM = "GO LIVE";
const VENUE_IDS = ["hyperliquid", "pacifica", "lighter", "extended", "paradex", "backpack", "variational", "real", "imperial"];
const ADAPTERS = new Set(["hyperliquid", "pacifica", "lighter", "extended", "paradex", "backpack"]);
const FEES: Record<string, [number, number]> = {
  hyperliquid: [0.00045, 0.00015], pacifica: [0.0004, 0.00015], lighter: [0, 0], extended: [0.00025, 0], paradex: [0.0002, 0], backpack: [0.0005, 0.0002],
};

const DEFAULTS: DeskSettings = {
  risk: { maxNotionalPerAccountUsd: 500, maxLeverage: 5, dailyLossLimitUsd: 100, weeklyFeeBudgetUsd: 100 },
  fundingArb: { minNetApr: 0.15, holdHours: 72, legNotionalUsd: 150, maxPriceGapPct: 0.02, maxPairs: 10, compound: "on", allocPct: 0.9, maxOiSharePct: 0.02, minVolume24hUsd: 100000, minLegOiUsd: 250000, minHistoryHours: 12, noHistoryHaircut: 0.4, maxBreakevenHours: 24, exitAfterHours: 2 },
  spreadArb: { minNetBps: 3, closeAtBps: 1, maxHoldMinutes: 60 },
  marketMaking: { halfSpreadBps: 4, inventorySkewBps: 6, fsvoBiasBps: 3 },
  points: { farmVenues: ["pacifica", "lighter"], maxCostApr: 0.1, maxCostBps: 3, rotateHours: 0 },
  fsvo: { symbols: ["BTC", "ETH", "SOL", "HYPE"], staleBars: 3, source: "code", colour: "dot" },
  desk: { maxBookSymbols: 8 },
  optimizer: { pointValueUsd: 0, everyDays: 7, autoApply: "off" },
  venues: Object.fromEntries(
    VENUE_IDS.map((id) => [id, { enabled: ADAPTERS.has(id), liveEnabled: false, maxAccounts: 10, takerFee: FEES[id]?.[0] ?? 0, makerFee: FEES[id]?.[1] ?? 0 }]),
  ),
  accounts: {},
};

// Copy of apps/worker/src/settings/schema.ts FIELDS.
export const DEMO_FIELDS: FieldDesc[] = [
  { section: "Risk", path: "risk.maxNotionalPerAccountUsd", label: "Max notional per account", kind: "number", unit: "$", min: 0, step: 10 },
  { section: "Risk", path: "risk.maxLeverage", label: "Max leverage", kind: "number", unit: "x", min: 1, max: 50, step: 0.5, help: "Account leverage above this is clamped." },
  { section: "Risk", path: "risk.dailyLossLimitUsd", label: "Daily loss limit per account", kind: "number", unit: "$", min: 0, step: 5 },
  { section: "Risk", path: "risk.weeklyFeeBudgetUsd", label: "Desk weekly fee budget", kind: "number", unit: "$", min: 0, step: 5, help: "New positions stop once the desk has paid this much in fees this week." },
  { section: "Funding arb", path: "fundingArb.minNetApr", label: "Min net APR (profit trades)", kind: "number", scale: 100, unit: "%", step: 1, help: "After taker fees, spread and slippage, open and close, both legs." },
  { section: "Funding arb", path: "fundingArb.holdHours", label: "Hold horizon", kind: "number", unit: "h", min: 1, step: 1, help: "Fees are amortised over this many hours when computing net APR." },
  { section: "Funding arb", path: "fundingArb.legNotionalUsd", label: "Leg size for cost estimate", kind: "number", unit: "$", min: 0, step: 10, help: "Book slippage is measured at this size." },
  { section: "Funding arb", path: "fundingArb.maxPriceGapPct", label: "Max cross-venue price gap", kind: "number", scale: 100, unit: "%", step: 0.1, help: "Bigger gaps usually mean two different contracts (redenominated token, different underlying). Never paired." },
  { section: "Funding arb", path: "fundingArb.maxPairs", label: "Max open pairs", kind: "number", min: 0, step: 1 },
  { section: "Funding arb", path: "fundingArb.compound", label: "Compound", kind: "select", options: ["on", "off"], help: "on = legs sized from current equity x leverage x allocation, so profits roll into bigger positions. off = fixed per-account size." },
  { section: "Funding arb", path: "fundingArb.allocPct", label: "Allocation per leg", kind: "number", scale: 100, unit: "%", step: 5, help: "Share of the smaller account's equity used per leg (times leverage). Leave headroom for margin moves." },
  { section: "Funding arb", path: "fundingArb.maxOiSharePct", label: "Max share of open interest", kind: "number", scale: 100, unit: "%", step: 0.5, help: "Never hold more than this share of a market's OI on either venue: thin markets can't be exited cleanly." },
  { section: "Funding arb", path: "fundingArb.minVolume24hUsd", label: "Min 24h volume", kind: "number", unit: "$", min: 0, step: 5000 },
  { section: "Funding arb", path: "fundingArb.minLegOiUsd", label: "Min open interest per leg", kind: "number", unit: "$", min: 0, step: 50000, help: "Profit trades only. The big APRs on scanner sites are almost all on thin markets that spike and can't be exited." },
  { section: "Funding arb", path: "fundingArb.minHistoryHours", label: "Funding history needed", kind: "number", unit: "h", min: 0, max: 24, step: 1, help: "Profit trades need this many of the last 24h observed on both legs, so we rank on what actually paid, not one hour's spike." },
  { section: "Funding arb", path: "fundingArb.noHistoryHaircut", label: "Rank without history at", kind: "number", scale: 100, unit: "% of snapshot", step: 5 },
  { section: "Funding arb", path: "fundingArb.maxBreakevenHours", label: "Max breakeven", kind: "number", unit: "h", min: 1, step: 1, help: "Fees and spread must be paid back by funding within this long. Most spikes fade inside a day." },
  { section: "Funding arb", path: "fundingArb.exitAfterHours", label: "Exit after spread negative for", kind: "number", unit: "h", min: 0, step: 0.5, help: "Funding is noisy hour to hour. Only close once the spread has been against us this long and the pair no longer qualifies." },
  { section: "Spread arb", path: "spreadArb.minNetBps", label: "Min net spread to open", kind: "number", unit: "bps", step: 0.5 },
  { section: "Spread arb", path: "spreadArb.closeAtBps", label: "Close when spread is at or below", kind: "number", unit: "bps", step: 0.5 },
  { section: "Spread arb", path: "spreadArb.maxHoldMinutes", label: "Close after", kind: "number", unit: "min", min: 1, step: 5 },
  { section: "Market making", path: "marketMaking.halfSpreadBps", label: "Half spread", kind: "number", unit: "bps", min: 0.1, step: 0.5 },
  { section: "Market making", path: "marketMaking.inventorySkewBps", label: "Inventory skew at max inventory", kind: "number", unit: "bps", min: 0, step: 0.5 },
  { section: "Market making", path: "marketMaking.fsvoBiasBps", label: "FSVZO confluence bias", kind: "number", unit: "bps", min: 0, step: 0.5, help: "Quotes shift toward the trend by this much at full confluence." },
  { section: "Points", path: "points.farmVenues", label: "Farmed venues", kind: "venues", help: "Hedged trades with one leg on these venues are allowed at a small expected cost." },
  { section: "Points", path: "points.maxCostApr", label: "Max cost for funding-arb points trades", kind: "number", scale: 100, unit: "% APR", min: 0, step: 1 },
  { section: "Points", path: "points.maxCostBps", label: "Max cost for spread-arb points trades", kind: "number", unit: "bps", min: 0, step: 0.5 },
  { section: "Points", path: "points.rotateHours", label: "Rotate funding pairs every", kind: "number", unit: "h", min: 0, step: 1, help: "0 = never. Closing and reopening generates volume." },
  { section: "FSVZO", path: "fsvo.symbols", label: "Symbols", kind: "list", help: "Comma-separated. Also the symbols market makers quote." },
  { section: "FSVZO", path: "fsvo.staleBars", label: "Signal goes stale after", kind: "number", unit: "bars", min: 1, step: 1 },
  { section: "FSVZO", path: "fsvo.source", label: "Signal source", kind: "select", options: ["code", "webhook", "both"], help: "code = built-in FSVZO on Hyperliquid candles (no TradingView plan needed). webhook = TradingView alerts." },
  { section: "FSVZO", path: "fsvo.colour", label: "Colour rule", kind: "select", options: ["dot", "line"], help: "dot = perpbot states (overbought/oversold flip the colour). line = rising long, falling short, like the chart line." },
  { section: "Optimiser", path: "optimizer.pointValueUsd", label: "Value of one point", kind: "number", unit: "$", min: 0, step: 0.01, help: "Lets points count toward each account's score. 0 = rank on PnL only." },
  { section: "Optimiser", path: "optimizer.everyDays", label: "Run the planner every", kind: "number", unit: "days", min: 1, max: 60, step: 1 },
  { section: "Optimiser", path: "optimizer.autoApply", label: "Auto-apply proposals", kind: "select", options: ["off", "on"], help: "off = proposals wait on the Optimiser page for you to approve. Changes stay inside the risk limits." },
  { section: "Desk", path: "desk.maxBookSymbols", label: "Order books fetched per venue per tick", kind: "number", min: 1, max: 40, step: 1, help: "More books = better cost estimates, more API calls." },
];

const BUILT_IN: { info: PresetInfo; patch: Record<string, unknown> }[] = [
  { info: { name: "Default", description: "Values from the worker's environment at boot.", builtIn: true, createdAt: 0 }, patch: {} },
  {
    info: { name: "Conservative", description: "Higher bars to trade, smaller sizes, tighter loss limits.", builtIn: true, createdAt: 0 },
    patch: {
      risk: { maxNotionalPerAccountUsd: 250, maxLeverage: 3, dailyLossLimitUsd: 40, weeklyFeeBudgetUsd: 40 },
      fundingArb: { minNetApr: 0.3, maxPriceGapPct: 0.01, maxPairs: 4 }, spreadArb: { minNetBps: 6 }, marketMaking: { halfSpreadBps: 8 }, points: { maxCostApr: 0.03, maxCostBps: 1 },
    },
  },
  {
    info: { name: "Points farming", description: "Pays a small, capped cost for volume on Pacifica and Lighter. Profit trades still come first.", builtIn: true, createdAt: 0 },
    patch: { fundingArb: { maxPairs: 20 }, points: { farmVenues: ["pacifica", "lighter"], maxCostApr: 0.1, maxCostBps: 3, rotateHours: 24 }, marketMaking: { halfSpreadBps: 3 } },
  },
];

type Full = ChangeLogEntry & { before: DeskSettings; after: DeskSettings };
const g = globalThis as unknown as { __deskDemoSettings?: { cur: DeskSettings; log: Full[]; presets: { info: PresetInfo; body: DeskSettings }[] } };
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const mem = (g.__deskDemoSettings ??= { cur: clone(DEFAULTS), log: [], presets: [] });
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

export class DemoSettingsError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

function merge(base: unknown, patch: unknown): unknown {
  if (!isObj(patch) || !isObj(base)) return clone(patch);
  const out: Record<string, unknown> = clone(base);
  for (const [k, v] of Object.entries(patch)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    if (v === null) delete out[k];
    else out[k] = isObj(v) && isObj(out[k]) ? merge(out[k], v) : clone(v);
  }
  return out;
}

function diff(a: unknown, b: unknown, path = ""): SettingsChange[] {
  if (isObj(a) && isObj(b)) return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().flatMap((k) => diff(a[k], b[k], path ? `${path}.${k}` : k));
  return JSON.stringify(a) === JSON.stringify(b) ? [] : [{ path, from: a, to: b }];
}

const at = (o: unknown, path: string) => path.split(".").reduce<unknown>((x, k) => (isObj(x) ? x[k] : undefined), o);

/** Light validation: known sections only, numbers finite and in range. The worker does the full zod check. */
function validate(s: DeskSettings) {
  const known = new Set([...Object.keys(DEFAULTS)]);
  for (const k of Object.keys(s)) if (!known.has(k)) throw new DemoSettingsError(`Unknown setting "${k}"`);
  for (const f of DEMO_FIELDS) {
    const v = at(s, f.path);
    if (f.kind === "number") {
      if (typeof v !== "number" || !Number.isFinite(v)) throw new DemoSettingsError(`${f.label} must be a number`);
      if ((f.min !== undefined && v < f.min) || (f.max !== undefined && v > f.max)) throw new DemoSettingsError(`${f.label} is out of range`);
    } else if (!Array.isArray(v)) throw new DemoSettingsError(`${f.label} must be a list`);
  }
  for (const [id, v] of Object.entries(s.venues)) if (!Number.isInteger(v.maxAccounts) || v.maxAccounts < 0 || v.maxAccounts > 10) throw new DemoSettingsError(`${id}: max accounts must be 0 to 10`);
}

function commit(next: DeskSettings, kind: ChangeLogEntry["kind"], note?: string, confirm?: string) {
  validate(next);
  const before = mem.cur;
  const changes = diff(before, next);
  if (!changes.length) return null;
  const esc = [
    ...Object.entries(next.venues).filter(([id, v]) => v.liveEnabled && !before.venues[id]?.liveEnabled).map(([id]) => `venue ${id} live-enabled`),
    ...Object.entries(next.accounts).filter(([id, o]) => o.mode === "live" && before.accounts[id]?.mode !== "live").map(([id]) => `account ${id} set to live`),
  ];
  if (esc.length && confirm !== CONFIRM) throw new DemoSettingsError(`Type "${CONFIRM}" to confirm: ${esc.join(", ")}.`, 428);
  const e: Full = { id: crypto.randomUUID(), ts: Date.now(), kind, note, changes, before, after: next };
  mem.log.unshift(e);
  mem.log.length = Math.min(mem.log.length, 200);
  mem.cur = next;
  return e;
}

const presetList = (): PresetInfo[] => [...BUILT_IN.map((b) => b.info), ...mem.presets.map((p) => p.info)];
const presetBody = (name: string): DeskSettings | undefined => {
  const b = BUILT_IN.find((x) => x.info.name === name);
  if (b) return merge(DEFAULTS, b.patch) as DeskSettings;
  return mem.presets.find((p) => p.info.name === name)?.body;
};

export function demoSettings(accounts: { id: string; wallet: string; venue: string }[]): SettingsResponse {
  return { settings: clone(mem.cur), defaults: clone(DEFAULTS), fields: DEMO_FIELDS, presets: presetList(), confirmPhrase: CONFIRM, gates: { liveTrading: false, dryRun: true }, accounts };
}
export const demoCurrentSettings = () => clone(mem.cur);

export function demoUpdateSettings(patch: Record<string, unknown>, note?: string, confirm?: string) {
  const e = commit(merge(mem.cur, patch) as DeskSettings, "update", note, confirm);
  return { settings: clone(mem.cur), changed: e?.changes ?? [], id: e?.id ?? null };
}

export const demoSettingsLog = (): ChangeLogEntry[] => mem.log.map((e) => ({ id: e.id, ts: e.ts, kind: e.kind, note: e.note, changes: e.changes }));

export function demoRevert(id: string, confirm?: string) {
  const e = mem.log.find((x) => x.id === id);
  if (!e) throw new DemoSettingsError(`No change ${id}`, 404);
  const r = commit(clone(e.before), "revert", `revert of ${new Date(e.ts).toISOString()} (${e.kind}${e.note ? `: ${e.note}` : ""})`, confirm);
  return { settings: clone(mem.cur), changed: r?.changes ?? [] };
}

export function demoPreset(action: "save" | "load" | "clone" | "delete", name: string, from?: string, description?: string) {
  const exists = (n: string) => presetList().some((p) => p.name.toLowerCase() === n.toLowerCase());
  if (action === "save") {
    if (BUILT_IN.some((b) => b.info.name.toLowerCase() === name.toLowerCase())) throw new DemoSettingsError(`"${name}" is a built-in preset; pick another name`);
    mem.presets = mem.presets.filter((p) => p.info.name.toLowerCase() !== name.toLowerCase());
    mem.presets.push({ info: { name, description, builtIn: false, createdAt: Date.now() }, body: clone(mem.cur) });
  } else if (action === "clone") {
    const body = presetBody(from ?? "");
    if (!body) throw new DemoSettingsError(`No preset "${from}"`, 404);
    if (exists(name)) throw new DemoSettingsError(`Preset "${name}" already exists`);
    mem.presets.push({ info: { name, builtIn: false, createdAt: Date.now() }, body: clone(body) });
  } else if (action === "delete") {
    if (BUILT_IN.some((b) => b.info.name === name)) throw new DemoSettingsError("Built-in presets can't be deleted");
    if (!mem.presets.some((p) => p.info.name === name)) throw new DemoSettingsError(`No preset "${name}"`, 404);
    mem.presets = mem.presets.filter((p) => p.info.name !== name);
  } else {
    const body = presetBody(name);
    if (!body) throw new DemoSettingsError(`No preset "${name}"`, 404);
    const venues = Object.fromEntries(Object.entries(merge(mem.cur.venues, body.venues) as DeskSettings["venues"]).map(([id, v]) => [id, { ...v, liveEnabled: mem.cur.venues[id]?.liveEnabled ?? false }]));
    commit({ ...clone(body), venues, accounts: clone(mem.cur.accounts) }, "preset", `loaded preset "${name}"`);
  }
  return { presets: presetList(), settings: clone(mem.cur) };
}
