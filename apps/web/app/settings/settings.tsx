"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useDesk } from "@/components/desk-provider";
import { byVenuePriority } from "@/components/mode";
import { ErrorBanner, LoadState, Note, PageTitle, Panel } from "@/components/ui";
import { ago } from "@/lib/format";
import { ConfirmNeeded, fmtValue, presetAction, revertChange, saveSettings, useSettings, useSettingsLog } from "@/lib/settings-client";
import { MODES, type DeskSettings, type FieldDesc, type VenueSettings } from "@/lib/types";

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const get = (o: unknown, path: string) => path.split(".").reduce<unknown>((x, k) => (isObj(x) ? x[k] : undefined), o);
/** Rounds away float noise from scaling (0.15 * 100 = 15.000000000000002). */
const clean = (n: number) => Number(n.toPrecision(10));

function toDisplay(f: FieldDesc, v: unknown): string {
  if (f.kind === "number") return typeof v === "number" ? String(clean(v * (f.scale ?? 1))) : "";
  if (f.kind === "select") return typeof v === "string" ? v : "";
  return Array.isArray(v) ? v.join(", ") : "";
}
function fromDisplay(f: FieldDesc, s: string): unknown {
  if (f.kind === "number") return s.trim() === "" ? NaN : clean(Number(s) / (f.scale ?? 1));
  if (f.kind === "select") return s;
  return s.split(",").map((x) => x.trim()).filter(Boolean).map((x) => (f.path === "fsvo.symbols" ? x.toUpperCase() : x.toLowerCase()));
}
/** Builds {a: {b: v}} from "a.b". */
function setPath(target: Record<string, unknown>, path: string, v: unknown) {
  const ks = path.split(".");
  let o = target;
  for (const k of ks.slice(0, -1)) o = (o[k] ??= {}) as Record<string, unknown>;
  o[ks[ks.length - 1]] = v;
}

type Flash = { ok: boolean; text: string } | undefined;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/* ---------------- gates + mode ladder ---------------- */

function Gates({ gates }: { gates: { liveTrading: boolean; dryRun: boolean } }) {
  const { data } = useDesk();
  const counts = MODES.map((m) => [m, (data?.accounts ?? []).filter((a) => a.mode === m).length] as const);
  const row = (ok: boolean, name: string, detail: string) => (
    <li className="flex items-start gap-2">
      <span aria-hidden className={`mt-1 size-2 shrink-0 rounded-[1px] ${ok ? "bg-hot" : "bg-line-strong"}`} />
      <span><span className="text-text">{name}</span> <span className="text-dim">{detail}</span></span>
    </li>
  );
  return (
    <Panel title="Mode ladder" aside="off → paper → testnet → live" className="mb-4">
      <div className="grid gap-4 px-3.5 py-3 text-xs md:grid-cols-2">
        <div>
          <p className="mb-2 text-dim">An account only places live orders when every gate is open. Red = open.</p>
          <ul className="space-y-1.5">
            {row(gates.liveTrading, "LIVE_TRADING=true", `worker env (now ${gates.liveTrading})`)}
            {row(!gates.dryRun, "DRY_RUN=false", `worker env (now ${gates.dryRun})`)}
            {row(false, "venue live-enabled", "Venues table below, needs the typed phrase")}
            {row(false, "account set to live", "Wallets page, needs the typed phrase")}
            {row(false, "live signer for that venue", "milestone 6; none exist yet, so everything runs on paper")}
          </ul>
        </div>
        <div>
          <p className="mb-2 text-dim">Accounts by requested mode</p>
          <div className="grid grid-cols-4 gap-px overflow-hidden rounded border border-line bg-line">
            {counts.map(([m, n]) => (
              <div key={m} className="bg-panel px-2.5 py-1.5">
                <div className="text-2xs text-dim">{m}</div>
                <div className="num">{n}</div>
              </div>
            ))}
          </div>
          <p className="mt-2 text-2xs text-faint">Change an account&apos;s mode, strategy or size on its <Link href="/wallets" className="underline">wallet page</Link>.</p>
        </div>
      </div>
    </Panel>
  );
}

/* ---------------- presets ---------------- */

function Presets({ s, onChange }: { s: NonNullable<ReturnType<typeof useSettings>["data"]>; onChange: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<Flash>();
  async function run(action: "save" | "load" | "clone" | "delete", n: string, from?: string) {
    if (action === "delete" && !window.confirm(`Delete preset "${n}"?`)) return;
    setBusy(true);
    setFlash(undefined);
    try {
      await presetAction(action, n, from);
      setFlash({ ok: true, text: action === "load" ? `Loaded "${n}". Account overrides and live switches were kept.` : action === "save" ? `Saved "${n}".` : action === "clone" ? `Cloned to "${n}".` : `Deleted "${n}".` });
      if (action === "save") setName("");
      onChange();
    } catch (e) {
      setFlash({ ok: false, text: errText(e) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel title="Presets" aside="presets never change account overrides or live switches">
      <ul className="divide-y divide-line">
        {s.presets.map((p) => (
          <li key={p.name} className="flex flex-wrap items-center gap-2 px-3.5 py-2">
            <div className="min-w-0 flex-1">
              <div className="text-[0.8125rem] font-[600]">{p.name} {p.builtIn && <span className="chip ml-1">built-in</span>}</div>
              {p.description && <div className="text-2xs text-dim">{p.description}</div>}
            </div>
            <button type="button" className="btn min-h-8 px-2.5 text-xs" disabled={busy} onClick={() => run("load", p.name)}>Load</button>
            <button type="button" className="btn min-h-8 px-2.5 text-xs" disabled={busy} onClick={() => { const n = window.prompt(`Name for the copy of "${p.name}"`, `${p.name} copy`); if (n) void run("clone", n.trim(), p.name); }}>Clone</button>
            {!p.builtIn && <button type="button" className="btn min-h-8 px-2.5 text-xs text-down" disabled={busy} onClick={() => run("delete", p.name)}>Delete</button>}
          </li>
        ))}
      </ul>
      <form className="flex flex-wrap items-end gap-2 border-t border-line px-3.5 py-3" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void run("save", name.trim()); }}>
        <label className="flex min-w-48 flex-1 flex-col gap-1 text-2xs text-dim">
          save current settings as
          <input className="field" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="e.g. Lighter MM tight" />
        </label>
        <button type="submit" className="btn" disabled={busy || !name.trim()}>Save preset</button>
      </form>
      {flash && <p role="status" className={`px-3.5 pb-3 text-xs ${flash.ok ? "text-dim" : "text-down"}`}>{flash.text}</p>}
    </Panel>
  );
}

/* ---------------- tuning form + venues ---------------- */

function Tuning({ s, onSaved }: { s: NonNullable<ReturnType<typeof useSettings>["data"]>; onSaved: () => void }) {
  const initial = useMemo(() => Object.fromEntries(s.fields.map((f) => [f.path, toDisplay(f, get(s.settings, f.path))])), [s]);
  const [draft, setDraft] = useState<Record<string, string>>(initial);
  const [venues, setVenues] = useState<Record<string, VenueSettings>>(s.settings.venues);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<Flash>();
  useEffect(() => { setDraft(initial); setVenues(s.settings.venues); }, [initial, s.settings.venues]);

  const dirtyFields = s.fields.filter((f) => draft[f.path] !== initial[f.path]);
  const dirtyVenues = Object.keys(venues).filter((id) => JSON.stringify(venues[id]) !== JSON.stringify(s.settings.venues[id]));
  const invalid = dirtyFields.filter((f) => f.kind === "number" && !Number.isFinite(fromDisplay(f, draft[f.path]) as number));
  const sections = [...new Set(s.fields.map((f) => f.section))];
  const venueIds = Object.keys(venues).sort(byVenuePriority);

  async function save() {
    const patch: Record<string, unknown> = {};
    for (const f of dirtyFields) setPath(patch, f.path, fromDisplay(f, draft[f.path]));
    if (dirtyVenues.length) patch.venues = Object.fromEntries(dirtyVenues.map((id) => [id, venues[id]]));
    setBusy(true);
    setFlash(undefined);
    try {
      const changed = await saveSettings(patch, note || undefined, s.confirmPhrase);
      setFlash({ ok: true, text: `Saved ${changed.length} change${changed.length === 1 ? "" : "s"}. The desk uses them from its next tick.` });
      setNote("");
      onSaved();
    } catch (e) {
      setFlash({ ok: e instanceof ConfirmNeeded, text: errText(e) });
    } finally {
      setBusy(false);
    }
  }

  const fieldInput = (f: FieldDesc) => {
    const def = toDisplay(f, get(s.defaults, f.path));
    const dirty = draft[f.path] !== initial[f.path];
    const id = `f-${f.path}`;
    return (
      <div key={f.path} className="flex flex-col gap-1">
        <label htmlFor={id} className="text-2xs text-dim">{f.label}{f.unit ? <span className="text-faint"> ({f.unit})</span> : null}</label>
        {f.kind === "venues" ? (
          <div id={id} className="flex flex-wrap gap-1">
            {venueIds.map((v) => {
              const on = (fromDisplay(f, draft[f.path]) as string[]).includes(v);
              return (
                <button key={v} type="button" aria-pressed={on} className={`chip ${on ? "border-amber text-amber" : "hover:text-text"}`}
                  onClick={() => { const cur = fromDisplay(f, draft[f.path]) as string[]; setDraft({ ...draft, [f.path]: (on ? cur.filter((x) => x !== v) : [...cur, v]).join(", ") }); }}>
                  {v}
                </button>
              );
            })}
          </div>
        ) : f.kind === "select" ? (
          <select id={id} className={`field ${dirty ? "border-amber" : ""}`} value={draft[f.path]} onChange={(e) => setDraft({ ...draft, [f.path]: e.target.value })}>
            {(f.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        ) : (
          <input id={id} className={`field num ${dirty ? "border-amber" : ""}`} inputMode={f.kind === "number" ? "decimal" : "text"} type={f.kind === "number" ? "number" : "text"}
            step={f.step} min={f.min !== undefined ? f.min * (f.scale ?? 1) : undefined} max={f.max !== undefined ? f.max * (f.scale ?? 1) : undefined}
            value={draft[f.path]} onChange={(e) => setDraft({ ...draft, [f.path]: e.target.value })} />
        )}
        <span className="text-2xs text-faint">
          {f.help}
          {draft[f.path] !== def && f.kind !== "venues" && (
            <> {f.help ? " " : ""}Default {def || "none"}. <button type="button" className="underline" onClick={() => setDraft({ ...draft, [f.path]: def })}>use default</button></>
          )}
        </span>
      </div>
    );
  };

  const setVenue = (id: string, k: keyof VenueSettings, v: unknown) => setVenues({ ...venues, [id]: { ...venues[id], [k]: v } });
  const dirtyCount = dirtyFields.length + dirtyVenues.length;

  return (
    <>
      {sections.map((sec) => (
        <Panel key={sec} title={sec} className="mb-4">
          <div className="grid gap-x-4 gap-y-3 px-3.5 py-3 sm:grid-cols-2 lg:grid-cols-4">{s.fields.filter((f) => f.section === sec).map(fieldInput)}</div>
        </Panel>
      ))}

      <Panel title="Venues" aside="fees in bps; cap max 10 wallets per venue" className="mb-4">
        <div className="scroll-x">
          <table className="grid-table">
            <thead><tr><th className="stick">venue</th><th>trade</th><th className="r">max accounts</th><th className="r">taker bps</th><th className="r">maker bps</th><th>live orders</th></tr></thead>
            <tbody>
              {venueIds.map((id) => {
                const v = venues[id];
                const dirty = dirtyVenues.includes(id);
                return (
                  <tr key={id}>
                    <td className={`stick ${dirty ? "text-amber" : ""}`}>{id}</td>
                    <td><input type="checkbox" aria-label={`${id} enabled`} checked={v.enabled} onChange={(e) => setVenue(id, "enabled", e.target.checked)} /></td>
                    <td className="r"><input className="field num w-20 text-right" type="number" min={0} max={10} step={1} aria-label={`${id} max accounts`} value={v.maxAccounts} onChange={(e) => setVenue(id, "maxAccounts", Number(e.target.value))} /></td>
                    <td className="r"><input className="field num w-20 text-right" type="number" step={0.1} aria-label={`${id} taker fee bps`} value={clean(v.takerFee * 1e4)} onChange={(e) => setVenue(id, "takerFee", clean(Number(e.target.value) / 1e4))} /></td>
                    <td className="r"><input className="field num w-20 text-right" type="number" step={0.1} aria-label={`${id} maker fee bps`} value={clean(v.makerFee * 1e4)} onChange={(e) => setVenue(id, "makerFee", clean(Number(e.target.value) / 1e4))} /></td>
                    <td>
                      <label className={`inline-flex items-center gap-2 text-xs ${v.liveEnabled ? "text-hot" : "text-dim"}`}>
                        <input type="checkbox" checked={v.liveEnabled} onChange={(e) => setVenue(id, "liveEnabled", e.target.checked)} />
                        {v.liveEnabled ? "enabled" : "off"}
                      </label>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="border-t border-line px-3.5 py-2 text-2xs text-faint">
          Switching a venue off stops its data and trading on the next tick. Venues without an adapter (Imperial, REAL, Variational) get one in milestone 2.
          Turning live orders on asks you to type {s.confirmPhrase}; it is one of five gates and does nothing on its own.
        </p>
      </Panel>

      <div className="sticky bottom-16 z-10 mb-4 flex flex-wrap items-center gap-2 rounded-md border border-line-strong bg-raised/95 px-3.5 py-2.5 backdrop-blur md:bottom-3">
        <span className="text-xs text-dim">{dirtyCount ? `${dirtyCount} unsaved change${dirtyCount > 1 ? "s" : ""}` : "No unsaved changes"}</span>
        {invalid.length > 0 && <span className="text-xs text-down">Fix: {invalid.map((f) => f.label).join(", ")}</span>}
        <input className="field min-w-40 flex-1" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="note for the change log (optional)" aria-label="change note" />
        <button type="button" className="btn" disabled={!dirtyCount || busy} onClick={() => { setDraft(initial); setVenues(s.settings.venues); setFlash(undefined); }}>Discard</button>
        <button type="button" className="btn btn-primary" disabled={!dirtyCount || busy || invalid.length > 0} onClick={save}>{busy ? "Saving" : "Save changes"}</button>
        {flash && <span role="status" className={`basis-full text-xs ${flash.ok ? "text-dim" : "text-down"}`}>{flash.text}</span>}
      </div>
    </>
  );
}

/* ---------------- overrides, keys, change log ---------------- */

function Overrides({ settings }: { settings: DeskSettings }) {
  const rows = Object.entries(settings.accounts).sort(([a], [b]) => a.localeCompare(b));
  return (
    <Panel title="Account overrides" aside={`${rows.length} accounts`}>
      {!rows.length ? <Note>None. Every account runs its base config from accounts.json.</Note> : (
        <ul className="divide-y divide-line text-xs">
          {rows.map(([id, o]) => (
            <li key={id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3.5 py-2">
              <Link href={`/wallets/${id.split("-")[0]}#${id.split("-").slice(1).join("-")}`} className="num font-[600] underline-offset-2 hover:underline">{id}</Link>
              <span className="text-dim">{fmtValue(o)}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Keys() {
  return (
    <Panel title="Keys">
      <div className="space-y-2 px-3.5 py-3 text-xs text-dim">
        <p>Keys are write-only and never come back to this page. Use trade-only agent/API keys, never withdraw-capable ones.</p>
        <p>For now, add them on the machine running the worker: <code className="num text-text">npm run keys:add -w apps/worker</code> (encrypted in <code className="num">data/keystore.json</code>). Entering them here comes with testnet execution in milestone 5.</p>
        <p className="text-faint">Never paste a key into a chat, an issue, or this dashboard&apos;s notes.</p>
      </div>
    </Panel>
  );
}

function ChangeLog({ confirmPhrase, refreshKey, onReverted }: { confirmPhrase: string; refreshKey: number; onReverted: () => void }) {
  const log = useSettingsLog();
  const [busy, setBusy] = useState<string>();
  const [flash, setFlash] = useState<Flash>();
  const { refresh } = log;
  useEffect(() => { if (refreshKey) void refresh(); }, [refreshKey, refresh]);

  async function revert(id: string) {
    if (!window.confirm("Restore the settings exactly as they were before this change? (This is logged as a new change you can revert too.)")) return;
    setBusy(id);
    setFlash(undefined);
    try {
      await revertChange(id, confirmPhrase);
      setFlash({ ok: true, text: "Reverted." });
      onReverted();
    } catch (e) {
      setFlash({ ok: e instanceof ConfirmNeeded, text: errText(e) });
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <Panel title="Change log" aside="newest first">
      {flash && <p role="status" className={`px-3.5 pt-2 text-xs ${flash.ok ? "text-dim" : "text-down"}`}>{flash.text}</p>}
      {!log.data?.length ? <LoadState loading={log.loading} error={log.error} empty emptyText="No changes yet." /> : (
        <ul className="max-h-[32rem] divide-y divide-line overflow-y-auto">
          {log.data.map((e) => (
            <li key={e.id} className="px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="chip">{e.kind}</span>
                <span className="text-faint" title={new Date(e.ts).toISOString()}>{ago(e.ts)} ago</span>
                {e.note && <span className="text-text">{e.note}</span>}
                <button type="button" className="btn ml-auto min-h-7 px-2 text-2xs" disabled={!!busy} onClick={() => revert(e.id)}>{busy === e.id ? "Reverting" : "Revert"}</button>
              </div>
              <ul className="mt-1 space-y-0.5">
                {e.changes.slice(0, 12).map((c) => (
                  <li key={c.path} className="num text-2xs text-dim">{c.path}: {fmtValue(c.from)} → <span className="text-text">{fmtValue(c.to)}</span></li>
                ))}
                {e.changes.length > 12 && <li className="text-2xs text-faint">+{e.changes.length - 12} more</li>}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function Settings() {
  const s = useSettings();
  const [logKey, setLogKey] = useState(0);
  const after = () => { void s.refresh(); setLogKey((k) => k + 1); };
  return (
    <>
      <PageTitle title="Settings">Everything the desk trades on. Changes apply on the next tick, no restart.</PageTitle>
      <ErrorBanner error={s.data ? s.error : undefined} />
      {!s.data ? (
        <Panel title="Settings"><LoadState loading={s.loading} error={s.error} empty emptyText="No settings." /></Panel>
      ) : (
        <>
          <Gates gates={s.data.gates} />
          <Tuning s={s.data} onSaved={after} />
          <div className="mb-4 grid gap-4 lg:grid-cols-2">
            <Presets s={s.data} onChange={after} />
            <div className="grid gap-4">
              <Overrides settings={s.data.settings} />
              <Keys />
            </div>
          </div>
          <ChangeLog confirmPhrase={s.data.confirmPhrase} refreshKey={logKey} onReverted={after} />
        </>
      )}
    </>
  );
}
