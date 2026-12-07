"use client";

import { postDesk, usePoll } from "./client";
import type { ChangeLogEntry, SettingsChange, SettingsResponse } from "./types";

/** Settings don't change on their own, so these load once and refresh after each write. */
export const useSettings = () => usePoll<SettingsResponse>("settings", 0);
export const useSettingsLog = () => usePoll<ChangeLogEntry[]>("settings/log", 0);

export class ConfirmNeeded extends Error {}

/**
 * Saves a settings patch. If the worker answers that a live gate needs the typed phrase, asks for it
 * (window.prompt keeps it a deliberate, separate act) and retries once with it.
 */
export async function saveSettings(patch: Record<string, unknown>, note?: string, confirmPhrase?: string): Promise<SettingsChange[]> {
  try {
    return (await postDesk<{ changed: SettingsChange[] }>("settings", { patch, note })).changed;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!confirmPhrase || !msg.includes(`"${confirmPhrase}"`)) throw e;
    const typed = window.prompt(`${msg}\n\nThis does not place live orders by itself: LIVE_TRADING and DRY_RUN on the worker must also allow it.`);
    if (typed === null) throw new ConfirmNeeded("Cancelled: nothing changed.");
    return (await postDesk<{ changed: SettingsChange[] }>("settings", { patch, note, confirm: typed })).changed;
  }
}

export async function revertChange(id: string, confirmPhrase: string) {
  try {
    return await postDesk("settings/revert", { id });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!msg.includes(`"${confirmPhrase}"`)) throw e;
    const typed = window.prompt(msg);
    if (typed === null) throw new ConfirmNeeded("Cancelled: nothing changed.");
    return await postDesk("settings/revert", { id, confirm: typed });
  }
}

export const presetAction = (action: "save" | "load" | "clone" | "delete", name: string, from?: string) => postDesk("presets", { action, name, from });

export function fmtValue(v: unknown): string {
  if (v === undefined) return "unset";
  if (Array.isArray(v)) return v.length ? v.join(", ") : "none";
  if (typeof v === "object" && v !== null) return Object.entries(v).map(([k, x]) => `${k}: ${fmtValue(x)}`).join("; ");
  return String(v);
}
