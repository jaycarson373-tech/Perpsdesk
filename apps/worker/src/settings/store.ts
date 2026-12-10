import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG } from "../config.js";
import { readJson, writeJson } from "../store/store.js";
import { applySettings, DEFAULT_SETTINGS } from "./apply.js";
import { DeskSettings } from "./schema.js";

/**
 * Settings persistence: data/settings.json (current), data/presets.json (saved presets),
 * data/settings_log.jsonl (every change with a full before/after snapshot, so any change can be reverted).
 */

export const LIVE_CONFIRM_PHRASE = "GO LIVE";

export interface Change { path: string; from: unknown; to: unknown }
export interface ChangeLogEntry {
  id: string;
  ts: number;
  kind: "update" | "preset" | "revert" | "reset";
  note?: string;
  changes: Change[];
  before: DeskSettings;
  after: DeskSettings;
}
export interface Preset { name: string; builtIn: boolean; createdAt: number; description?: string; settings: PresetBody }
/** Presets carry strategy/risk/venue tuning but never per-account overrides or live switches. */
export type PresetBody = Omit<DeskSettings, "accounts">;

export class SettingsError extends Error {
  constructor(message: string, public status = 400, public issues?: unknown) { super(message); }
}

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** Objects merge recursively, arrays and scalars replace, null deletes the key (used to clear an account override). */
export function deepMerge(base: unknown, patch: unknown): unknown {
  if (!isObj(patch) || !isObj(base)) return clone(patch);
  const out: Record<string, unknown> = clone(base);
  for (const [k, v] of Object.entries(patch)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    if (v === null) delete out[k];
    else out[k] = isObj(v) && isObj(out[k]) ? deepMerge(out[k], v) : clone(v);
  }
  return out;
}

/** Flat list of leaf differences, for the change log. */
export function diff(a: unknown, b: unknown, path = ""): Change[] {
  if (isObj(a) && isObj(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
    return keys.flatMap((k) => diff(a[k], b[k], path ? `${path}.${k}` : k));
  }
  return JSON.stringify(a) === JSON.stringify(b) ? [] : [{ path, from: a, to: b }];
}

/** Does going from `before` to `after` open a live gate? Those changes need the typed confirmation. */
function liveEscalations(before: DeskSettings, after: DeskSettings): string[] {
  const out: string[] = [];
  for (const [id, v] of Object.entries(after.venues)) if (v.liveEnabled && !before.venues[id]?.liveEnabled) out.push(`venue ${id} live-enabled`);
  for (const [id, o] of Object.entries(after.accounts)) if (o.mode === "live" && before.accounts[id]?.mode !== "live") out.push(`account ${id} set to live`);
  return out;
}

const BUILT_IN: (Omit<Preset, "settings" | "createdAt" | "builtIn"> & { patch: Record<string, unknown> })[] = [
  { name: "Default", description: "Values from the worker's environment at boot.", patch: {} },
  {
    name: "Conservative",
    description: "Higher bars to trade, smaller sizes, tighter loss limits.",
    patch: {
      risk: { maxNotionalPerAccountUsd: 250, maxLeverage: 3, dailyLossLimitUsd: 40, weeklyFeeBudgetUsd: 40 },
      fundingArb: { minNetApr: 0.3, maxPriceGapPct: 0.01, maxPairs: 4 },
      spreadArb: { minNetBps: 6 },
      marketMaking: { halfSpreadBps: 8 },
      points: { maxCostApr: 0.03, maxCostBps: 1 },
    },
  },
  {
    name: "Points farming",
    description: "Pays a small, capped cost for volume on Pacifica and Lighter. Profit trades still come first.",
    patch: {
      fundingArb: { maxPairs: 20 },
      points: { farmVenues: ["pacifica", "lighter"], maxCostApr: 0.1, maxCostBps: 3, rotateHours: 24 },
      marketMaking: { halfSpreadBps: 3 },
    },
  },
  {
    // fsvo-lab results/mm_real_3d.md (3-day mainnet tape, 2026-12-07..10): quoting 2-5 bps from last price lost
    // ~$390-450 per $1M filled (adverse selection); per-market tuned quotes were ~breakeven out-of-sample but only
    // ~$32k/day of fills. Taker on REAL costs ~1.9 bps fee + ~0.25 bps half-spread = ~$215 per $1M, i.e. cheaper
    // volume than quoting. So: wide, small, inventory-skewed quotes; volume comes from taker funding/spread trades.
    name: "REAL mainnet (tape-tested)",
    description: "Wide 10 bps quotes with inventory skew (tight quoting lost ~$400/$1M on the REAL tape); REAL volume via taker trades capped at 2.5 bps cost.",
    patch: {
      marketMaking: { halfSpreadBps: 10, inventorySkewBps: 10 },
      points: { farmVenues: ["real"], maxCostBps: 2.5, maxCostApr: 0.1 },
    },
  },
];

const stripAccounts = ({ accounts: _a, ...rest }: DeskSettings): PresetBody => rest;

export class SettingsStore {
  private current: DeskSettings;

  constructor() {
    const saved = readJson<unknown>("settings", null);
    // Saved settings win, but merged over today's defaults so venues/fields added since are filled in.
    const merged = saved ? deepMerge(DEFAULT_SETTINGS, saved) : clone(DEFAULT_SETTINGS);
    const parsed = DeskSettings.safeParse(merged);
    if (!parsed.success) {
      console.error("[settings] saved settings invalid, using defaults:", parsed.error.issues.slice(0, 5));
      this.current = clone(DEFAULT_SETTINGS);
    } else this.current = parsed.data;
    applySettings(this.current);
  }

  get(): DeskSettings { return clone(this.current); }
  defaults(): DeskSettings { return clone(DEFAULT_SETTINGS); }

  /** Validates `next`, enforces the live confirmation, saves, applies, logs. Returns the log entry (null if nothing changed). */
  private commit(nextRaw: unknown, kind: ChangeLogEntry["kind"], opts: { note?: string; confirm?: string }): ChangeLogEntry | null {
    const parsed = DeskSettings.safeParse(nextRaw);
    if (!parsed.success) throw new SettingsError("Invalid settings", 400, parsed.error.issues.slice(0, 20));
    const before = this.current, after = parsed.data;
    const changes = diff(before, after);
    if (!changes.length) return null;
    const esc = liveEscalations(before, after);
    if (esc.length && opts.confirm !== LIVE_CONFIRM_PHRASE)
      throw new SettingsError(`Type "${LIVE_CONFIRM_PHRASE}" to confirm: ${esc.join(", ")}.`, 428);
    const entry: ChangeLogEntry = { id: randomUUID(), ts: Date.now(), kind, note: opts.note, changes, before, after };
    this.current = after;
    writeJson("settings", after);
    mkdirSync(CONFIG.dataDir, { recursive: true });
    appendFileSync(join(CONFIG.dataDir, "settings_log.jsonl"), JSON.stringify(entry) + "\n");
    applySettings(after);
    return entry;
  }

  update(patch: unknown, opts: { note?: string; confirm?: string } = {}) {
    if (!isObj(patch)) throw new SettingsError("patch must be an object");
    return this.commit(deepMerge(this.current, patch), "update", opts);
  }

  log(limit = 100): ChangeLogEntry[] {
    const f = join(CONFIG.dataDir, "settings_log.jsonl");
    if (!existsSync(f)) return [];
    return readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as ChangeLogEntry).reverse().slice(0, limit);
  }

  /** Restores the settings exactly as they were before change `id`. Going back to a live state still needs the confirmation. */
  revert(id: string, opts: { confirm?: string } = {}) {
    const e = this.log(10_000).find((x) => x.id === id);
    if (!e) throw new SettingsError(`No change ${id}`, 404);
    return this.commit(e.before, "revert", { note: `revert of ${new Date(e.ts).toISOString()} (${e.kind}${e.note ? `: ${e.note}` : ""})`, confirm: opts.confirm });
  }

  /* ---------------- presets ---------------- */

  presets(): Preset[] {
    const builtIn = BUILT_IN.map((p): Preset => ({
      name: p.name, description: p.description, builtIn: true, createdAt: 0,
      settings: stripAccounts(DeskSettings.parse(deepMerge(DEFAULT_SETTINGS, p.patch))),
    }));
    return [...builtIn, ...readJson<Preset[]>("presets", [])];
  }

  private saveUserPresets(list: Preset[]) { writeJson("presets", list.filter((p) => !p.builtIn)); }

  savePreset(name: string, description?: string) {
    const n = name.trim();
    if (!n) throw new SettingsError("Preset needs a name");
    if (BUILT_IN.some((b) => b.name.toLowerCase() === n.toLowerCase())) throw new SettingsError(`"${n}" is a built-in preset; pick another name`);
    const user = this.presets().filter((p) => !p.builtIn && p.name.toLowerCase() !== n.toLowerCase());
    user.push({ name: n, description, builtIn: false, createdAt: Date.now(), settings: stripAccounts(this.get()) });
    this.saveUserPresets(user);
  }

  clonePreset(from: string, name: string) {
    const src = this.presets().find((p) => p.name === from);
    if (!src) throw new SettingsError(`No preset "${from}"`, 404);
    const n = name.trim();
    if (!n || this.presets().some((p) => p.name.toLowerCase() === n.toLowerCase())) throw new SettingsError(`Preset "${n}" already exists or is empty`);
    this.saveUserPresets([...this.presets().filter((p) => !p.builtIn), { ...clone(src), name: n, builtIn: false, createdAt: Date.now() }]);
  }

  deletePreset(name: string) {
    const p = this.presets().find((x) => x.name === name);
    if (!p) throw new SettingsError(`No preset "${name}"`, 404);
    if (p.builtIn) throw new SettingsError("Built-in presets can't be deleted");
    this.saveUserPresets(this.presets().filter((x) => !x.builtIn && x.name !== name));
  }

  /**
   * Loads a preset's tuning. Keeps per-account overrides and every venue's live switch as they are,
   * so loading a preset can never turn live trading on.
   */
  loadPreset(name: string) {
    const p = this.presets().find((x) => x.name === name);
    if (!p) throw new SettingsError(`No preset "${name}"`, 404);
    const venues = Object.fromEntries(
      Object.entries(deepMerge(this.current.venues, p.settings.venues) as DeskSettings["venues"]).map(([id, v]) => [id, { ...v, liveEnabled: this.current.venues[id]?.liveEnabled ?? false }]),
    );
    return this.commit({ ...clone(p.settings), venues, accounts: clone(this.current.accounts) }, "preset", { note: `loaded preset "${p.name}"` });
  }
}
