"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useDesk } from "@/components/desk-provider";
import { byVenuePriority, ModeChip } from "@/components/mode";
import { ErrorBanner, LoadState, Money, Note, PageTitle, Panel } from "@/components/ui";
import { usePoll } from "@/lib/client";
import { ago, int, num, px, strategyLabel, usd, usdCompact, usdSigned } from "@/lib/format";
import { ConfirmNeeded, fmtValue, saveSettings, useSettings, useSettingsLog } from "@/lib/settings-client";
import { MODES, STRATEGIES, TIMEFRAMES, type AccountOverride, type AccountRow, type FillRow } from "@/lib/types";

const net = (a: AccountRow) => a.realizedPnlUsd + a.unrealizedPnlUsd + a.fundingUsd - a.feesUsd;

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="bg-panel px-3 py-2">
      <div className="text-2xs text-dim">{label}</div>
      <div className="mt-0.5 text-[0.9375rem]">{children}</div>
    </div>
  );
}

/** Per-account overrides. Only fields that differ from the account's base config are sent. */
function OverrideEditor({ a, current, confirmPhrase, onSaved }: { a: AccountRow; current: AccountOverride | undefined; confirmPhrase: string; onSaved: () => void }) {
  const [draft, setDraft] = useState<AccountOverride>(() => ({
    mode: current?.mode ?? a.mode,
    enabled: current?.enabled ?? !(a.blockedReason === "disabled"),
    strategy: current?.strategy ?? a.strategy,
    sizeUsd: current?.sizeUsd ?? a.variant.sizeUsd,
    leverage: current?.leverage ?? a.variant.leverage,
    timeframe: current?.timeframe ?? a.variant.timeframe,
    orderStyle: current?.orderStyle ?? a.variant.orderStyle,
    note: current?.note ?? a.variant.note ?? "",
  }));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>();
  const set = <K extends keyof AccountOverride>(k: K, v: AccountOverride[K]) => setDraft((d) => ({ ...d, [k]: v }));

  async function save(clear = false) {
    setBusy(true);
    setMsg(undefined);
    try {
      const patch: AccountOverride = { ...draft };
      if (patch.strategy !== "fsvo") delete patch.timeframe;
      if (!patch.note) delete patch.note;
      const changed = await saveSettings({ accounts: { [a.id]: clear ? null : patch } }, `${a.id}: ${clear ? "cleared override" : "override"}`, confirmPhrase);
      setMsg({ ok: true, text: changed.length ? `Saved ${changed.length} change${changed.length > 1 ? "s" : ""}. Applies on the next tick.` : "Nothing changed." });
      onSaved();
    } catch (e) {
      setMsg({ ok: e instanceof ConfirmNeeded, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  const label = "flex flex-col gap-1 text-2xs text-dim";
  return (
    <div className="border-t border-line bg-ink/40 px-3.5 py-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
        <label className={label}>mode
          <select className="field" value={draft.mode} onChange={(e) => set("mode", e.target.value as AccountOverride["mode"])}>
            {MODES.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </label>
        <label className={label}>strategy
          <select className="field" value={draft.strategy} onChange={(e) => set("strategy", e.target.value as AccountOverride["strategy"])}>
            {STRATEGIES.map((s) => <option key={s} value={s}>{strategyLabel[s]}</option>)}
          </select>
        </label>
        <label className={label}>size $
          <input className="field num" type="number" min={0} step={5} value={draft.sizeUsd ?? ""} onChange={(e) => set("sizeUsd", Number(e.target.value))} />
        </label>
        <label className={label}>leverage
          <input className="field num" type="number" min={1} max={50} step={0.5} value={draft.leverage ?? ""} onChange={(e) => set("leverage", Number(e.target.value))} />
        </label>
        <label className={label}>timeframe
          <select className="field" value={draft.timeframe ?? "confluence"} disabled={draft.strategy !== "fsvo"} onChange={(e) => set("timeframe", e.target.value)}>
            {[...TIMEFRAMES, "confluence"].map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>
        <label className={label}>orders
          <select className="field" value={draft.orderStyle} onChange={(e) => set("orderStyle", e.target.value as "market" | "limit")}>
            <option value="market">market</option><option value="limit">limit</option>
          </select>
        </label>
        <label className={`${label} col-span-2`}>note
          <input className="field" maxLength={200} value={draft.note ?? ""} onChange={(e) => set("note", e.target.value)} placeholder="why this config" />
        </label>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="mr-2 inline-flex items-center gap-2 text-xs text-dim">
          <input type="checkbox" checked={draft.enabled ?? true} onChange={(e) => set("enabled", e.target.checked)} /> enabled
        </label>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => save()}>{busy ? "Saving" : "Save override"}</button>
        {current && <button type="button" className="btn" disabled={busy} onClick={() => save(true)}>Clear override</button>}
        {msg && <span role="status" className={`text-xs ${msg.ok ? "text-dim" : "text-down"}`}>{msg.text}</span>}
      </div>
      {draft.mode === "live" && (
        <p className="mt-2 text-2xs text-hot">
          Live needs all five gates: LIVE_TRADING=true and DRY_RUN=false on the worker, {a.venue} live-enabled in Settings, this account on live, and typing {confirmPhrase}.
          No live signer exists yet, so orders stay on paper until milestone 6.
        </p>
      )}
    </div>
  );
}

export function WalletDetail({ wallet }: { wallet: string }) {
  const { data, error, loading } = useDesk();
  const settings = useSettings();
  const log = useSettingsLog();
  const fills = usePoll<FillRow[]>(`fills?wallet=${encodeURIComponent(wallet)}&limit=100`);
  const [open, setOpen] = useState<string>();

  const rows = useMemo(() => (data?.accounts ?? []).filter((a) => a.wallet === wallet).sort((x, y) => byVenuePriority(x.venue, y.venue)), [data, wallet]);
  const t = {
    equity: rows.filter((a) => a.active).reduce((s, a) => s + a.equityUsd, 0),
    day: rows.reduce((s, a) => s + a.dayPnlUsd, 0),
    net: rows.reduce((s, a) => s + net(a), 0),
    fees: rows.reduce((s, a) => s + a.feesUsd, 0),
    funding: rows.reduce((s, a) => s + a.fundingUsd, 0),
    volume: rows.reduce((s, a) => s + a.volumeUsd, 0),
    points: rows.reduce((s, a) => s + (a.pointsWeek ?? 0), 0),
  };
  const byStrategy = STRATEGIES.map((s) => {
    const xs = rows.filter((a) => a.strategy === s && a.active);
    return { s, n: xs.length, net: xs.reduce((x, a) => x + net(a), 0), volume: xs.reduce((x, a) => x + a.volumeUsd, 0), fees: xs.reduce((x, a) => x + a.feesUsd, 0) };
  }).filter((x) => x.n);
  const history = (log.data ?? []).filter((e) => e.changes.some((c) => c.path.startsWith(`accounts.${wallet}-`)));

  const reload = () => { void settings.refresh(); void log.refresh(); };

  return (
    <>
      <PageTitle title={wallet.toUpperCase()}>
        <Link href="/wallets" className="underline-offset-2 hover:underline">← all wallets</Link>
      </PageTitle>
      <ErrorBanner error={data ? error : undefined} />
      {!rows.length ? (
        <Panel title="Accounts"><LoadState loading={loading} error={error} empty emptyText={`No accounts for ${wallet}.`} /></Panel>
      ) : (
        <>
          <section aria-label="Totals" className="mb-4 grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line sm:grid-cols-4 lg:grid-cols-7">
            <Stat label="equity"><span className="num">{usd(t.equity)}</span></Stat>
            <Stat label="today"><Money v={t.day} /></Stat>
            <Stat label="net PnL"><Money v={t.net} /></Stat>
            <Stat label="funding"><Money v={t.funding} /></Stat>
            <Stat label="fees"><span className="num">{usd(t.fees)}</span></Stat>
            <Stat label="volume"><span className="num">{usdCompact(t.volume)}</span></Stat>
            <Stat label="points this week"><span className="num">{int(t.points)}</span></Stat>
          </section>

          <Panel title="By venue" aside="tap a row to change its config" className="mb-4">
            <ul className="divide-y divide-line">
              {rows.map((a) => (
                <li key={a.id} id={a.venue} className="scroll-mt-20">
                  <button type="button" onClick={() => setOpen(open === a.id ? undefined : a.id)} aria-expanded={open === a.id} className="grid w-full grid-cols-2 items-start gap-x-3 gap-y-1 px-3.5 py-2.5 text-left hover:bg-raised sm:grid-cols-[9rem_10rem_1fr_6rem_6rem_6rem_7rem]">
                    <span><span className="font-[600]">{a.venue}</span><span className="ml-2"><ModeChip a={a} /></span></span>
                    <span className="text-xs">{strategyLabel[a.strategy]}<span className="text-faint"> {[a.variant.timeframe, `${a.variant.leverage}x`, `$${a.variant.sizeUsd}`].filter(Boolean).join(" ")}</span></span>
                    <span className="col-span-2 text-2xs sm:col-span-1">
                      {a.active ? (
                        a.positions.length ? a.positions.map((p) => <span key={p.symbol} className={`chip num mr-1 ${p.sizeBase > 0 ? "text-up" : "text-down"}`} title={`avg ${px(p.avgPx)}`}>{p.sizeBase > 0 ? "L" : "S"} {num(Math.abs(p.sizeBase), Math.abs(p.sizeBase) < 1 ? 4 : 2)} {p.symbol}</span>) : <span className="text-faint">flat{a.quoting ? `, quoting ${a.quoting}` : ""}</span>
                      ) : <span className="text-amber">{a.blockedReason}</span>}
                    </span>
                    <span className="text-right"><span className="block text-2xs text-dim sm:hidden">today</span><Money v={a.dayPnlUsd} /></span>
                    <span className="text-right"><span className="block text-2xs text-dim sm:hidden">net</span><Money v={net(a)} /></span>
                    <span className="num text-right text-dim" title="points this week">{a.pointsWeek === null ? "–" : `${int(a.pointsWeek)} pts`}</span>
                    <span className="num text-right text-dim" title="cost per point">{a.costPerPoint === null ? "–" : `${usdSigned(a.costPerPoint)}/pt`}</span>
                  </button>
                  {a.modeReason && a.active && <p className="px-3.5 pb-2 text-2xs text-faint">{a.mode}: {a.modeReason}</p>}
                  {open === a.id && settings.data && (
                    <OverrideEditor key={JSON.stringify(settings.data.settings.accounts[a.id] ?? {})} a={a} current={settings.data.settings.accounts[a.id]} confirmPhrase={settings.data.confirmPhrase} onSaved={reload} />
                  )}
                  {open === a.id && !settings.data && <Note tone={settings.error ? "error" : "dim"}>{settings.error ?? "Loading settings"}</Note>}
                </li>
              ))}
            </ul>
          </Panel>

          <div className="grid gap-4 lg:grid-cols-[1fr_1.4fr]">
            <Panel title="PnL by strategy">
              <table className="grid-table">
                <thead><tr><th>strategy</th><th className="r">accounts</th><th className="r">net</th><th className="r">volume</th><th className="r">fees</th></tr></thead>
                <tbody>
                  {byStrategy.map((x) => (
                    <tr key={x.s}><td>{strategyLabel[x.s]}</td><td className="r num">{x.n}</td><td className="r"><Money v={x.net} /></td><td className="r num">{usdCompact(x.volume)}</td><td className="r num">{usd(x.fees)}</td></tr>
                  ))}
                </tbody>
              </table>
              <h3 className="border-t border-line px-3.5 pt-3 text-xs font-[600] text-dim">Config changes on this wallet</h3>
              {history.length ? (
                <ul className="divide-y divide-line text-xs">
                  {history.slice(0, 15).map((e) => (
                    <li key={e.id} className="px-3.5 py-2">
                      <span className="text-faint">{ago(e.ts)} ago</span> {e.note && <span className="text-dim">{e.note}</span>}
                      {e.changes.filter((c) => c.path.startsWith(`accounts.${wallet}-`)).map((c) => (
                        <div key={c.path} className="num text-2xs text-faint">{c.path.replace("accounts.", "")}: {fmtValue(c.from)} → <span className="text-text">{fmtValue(c.to)}</span></div>
                      ))}
                    </li>
                  ))}
                </ul>
              ) : <Note>No overrides yet. Results per config are tracked from milestone 3.</Note>}
            </Panel>

            <Panel title="Recent fills" aside={fills.data ? `${fills.data.length} shown` : undefined}>
              {!fills.data?.length ? (
                <LoadState loading={fills.loading} error={fills.error} empty emptyText="No fills yet for this wallet." />
              ) : (
                <div className="scroll-x max-h-[28rem] overflow-y-auto">
                  <table className="grid-table">
                    <thead><tr><th>when</th><th>venue</th><th>side</th><th className="r">size</th><th>symbol</th><th className="r">price</th><th className="r">fee</th><th>type</th></tr></thead>
                    <tbody>
                      {fills.data.map((f) => (
                        <tr key={f.idempotencyKey}>
                          <td className="text-dim">{ago(f.ts)} ago</td>
                          <td>{f.venue}</td>
                          <td className={f.side === "buy" ? "text-up" : "text-down"}>{f.side}</td>
                          <td className="r num">{num(f.sizeBase, f.sizeBase < 1 ? 4 : 2)}</td>
                          <td>{f.symbol}</td>
                          <td className="r num">{px(f.px)}</td>
                          <td className="r num">{usd(f.feeUsd)}</td>
                          <td className="text-2xs text-dim">{f.maker ? "maker" : "taker"} · {f.mode}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          </div>
        </>
      )}
    </>
  );
}
