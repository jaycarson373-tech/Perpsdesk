"use client";

import { useMemo, useState } from "react";
import { useDesk } from "@/components/desk-provider";
import { ErrorBanner, LoadState, Money, PageTitle, Panel } from "@/components/ui";
import { postDesk, usePoll } from "@/lib/client";
import { int, num, usd, usdCompact } from "@/lib/format";
import { weekStart } from "@/lib/pointsModel";
import { PointsEntrySchema } from "@/lib/schemas";
import { POINTS_FEATURES, isFittedModel, type PointsEntry, type PointsFeature, type PointsLabResponse, type LabVenue, type PointsModelResult, type PointsRulesResponse, type VenuePointsRules } from "@/lib/types";

const FEATURE_LABEL: Record<PointsFeature, string> = {
  volumeUsd: "volume",
  makerVolumeUsd: "maker volume",
  avgOpenInterestUsd: "avg open interest",
  feesUsd: "fees",
  pnlUsd: "PnL",
  tradeCount: "trade count",
  activeDays: "active days",
};

function fitLabel(r2: number) {
  if (r2 >= 0.85) return "strong fit";
  if (r2 >= 0.6) return "usable fit";
  if (r2 >= 0.3) return "weak fit";
  return "no clear formula yet";
}

function ModelCard({ m }: { m: PointsModelResult }) {
  if (!isFittedModel(m)) {
    return (
      <div className="panel p-3.5">
        <div className="flex items-baseline justify-between"><h3 className="font-[650]">{m.venue}</h3><span className="num text-2xs text-dim">{m.rows} rows</span></div>
        <p className="mt-3 text-[0.8125rem] text-dim">Log {Math.max(0, 4 - m.rows)} more week-rows on this venue to fit a model.</p>
      </div>
    );
  }
  const maxCorr = Math.max(...POINTS_FEATURES.map((f) => Math.abs(m.correlation[f])), 0.01);
  return (
    <div className="panel p-3.5">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-[650]">{m.venue}</h3>
        <span className="num text-2xs text-dim">{m.rows} rows</span>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2.5">
        <div>
          <dt className="text-2xs text-dim">R{"²"}</dt>
          <dd className="num text-lg">{num(m.r2, 2)}</dd>
          <dd className={`text-2xs ${m.r2 >= 0.6 ? "text-up" : "text-amber"}`}>{fitLabel(m.r2)}</dd>
        </div>
        <div>
          <dt className="text-2xs text-dim">top driver</dt>
          <dd className="text-[0.9375rem] font-[600]">{FEATURE_LABEL[m.topDriver]}</dd>
          <dd className="num text-2xs text-dim">r = {num(m.correlation[m.topDriver], 2)}</dd>
        </div>
        <div>
          <dt className="text-2xs text-dim">points per $1k volume</dt>
          <dd className="num">{num(m.pointsPer1kVolume, 2)}</dd>
        </div>
        <div>
          <dt className="text-2xs text-dim">points per $1 fees</dt>
          <dd className="num">{m.pointsPerUsdFees ? num(m.pointsPerUsdFees, 1) : "–"}</dd>
        </div>
      </dl>
      <div className="mt-3 border-t border-line pt-2.5">
        <div className="mb-1 text-2xs text-dim">correlation with points</div>
        <ul className="grid gap-1">
          {POINTS_FEATURES.map((f) => {
            const c = m.correlation[f];
            return (
              <li key={f} className="grid grid-cols-[6.5rem_1fr_2.75rem] items-center gap-2 text-2xs">
                <span className={f === m.topDriver ? "text-text" : "text-dim"}>{FEATURE_LABEL[f]}</span>
                <span className="relative h-1.5 rounded-[2px] bg-ink" aria-hidden>
                  <span className={`absolute inset-y-0 left-0 rounded-[2px] ${f === m.topDriver ? "bg-amber" : "bg-line-strong"}`} style={{ width: `${(Math.abs(c) / maxCorr) * 100}%` }} />
                </span>
                <span className="num text-right text-2xs text-dim">{num(c, 2)}</span>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

type Draft = Record<"volumeUsd" | "makerVolumeUsd" | "avgOpenInterestUsd" | "feesUsd" | "pnlUsd" | "tradeCount" | "activeDays" | "points", string> & { accountId: string; note: string };
const emptyDraft = (accountId = ""): Draft => ({ accountId, volumeUsd: "", makerVolumeUsd: "", avgOpenInterestUsd: "", feesUsd: "", pnlUsd: "", tradeCount: "", activeDays: "", points: "", note: "" });
const NUM_FIELDS: { k: keyof Draft; l: string; step?: string }[] = [
  { k: "points", l: "points" },
  { k: "volumeUsd", l: "volume $" },
  { k: "makerVolumeUsd", l: "maker volume $" },
  { k: "avgOpenInterestUsd", l: "avg OI $" },
  { k: "feesUsd", l: "fees $", step: "0.01" },
  { k: "pnlUsd", l: "PnL $", step: "0.01" },
  { k: "tradeCount", l: "trades" },
  { k: "activeDays", l: "active days" },
];

interface DraftRow { accountId: string; volumeUsd: number; makerVolumeUsd: number; feesUsd: number; pnlUsd: number }

function AddWeek({ onSaved }: { onSaved: () => void }) {
  const { data } = useDesk();
  const accounts = data?.accounts ?? [];
  const [week, setWeek] = useState(() => weekStart());
  const [draft, setDraft] = useState<Draft>(emptyDraft());
  const [queue, setQueue] = useState<PointsEntry[]>([]);
  const [idem, setIdem] = useState(() => crypto.randomUUID());
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState(false);

  const acct = accounts.find((a) => a.id === draft.accountId);

  async function prefill() {
    if (!draft.accountId) return;
    try {
      const res = await fetch("/api/desk/points/draft", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rows = (await res.json()) as DraftRow[];
      const r = rows.find((x) => x.accountId === draft.accountId);
      if (!r) return setMsg({ ok: false, text: "The desk ledger has no row for this account." });
      setDraft((d) => ({ ...d, volumeUsd: String(Math.round(r.volumeUsd)), makerVolumeUsd: String(Math.round(r.makerVolumeUsd)), feesUsd: r.feesUsd.toFixed(2), pnlUsd: r.pnlUsd.toFixed(2) }));
      setMsg({ ok: true, text: "Filled volume, maker volume, fees and PnL from the desk ledger (lifetime totals). Adjust to this week if needed." });
    } catch (e) {
      setMsg({ ok: false, text: `Could not load the ledger draft: ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  function addRow() {
    if (!acct) return setMsg({ ok: false, text: "Pick an account first." });
    const n = (k: keyof Draft) => (draft[k] === "" ? undefined : Number(draft[k]));
    const parsed = PointsEntrySchema.safeParse({
      week, accountId: acct.id, wallet: acct.wallet, venue: acct.venue, strategy: acct.strategy,
      volumeUsd: n("volumeUsd") ?? 0, makerVolumeUsd: n("makerVolumeUsd"), avgOpenInterestUsd: n("avgOpenInterestUsd"),
      feesUsd: n("feesUsd"), pnlUsd: n("pnlUsd"), tradeCount: n("tradeCount"), activeDays: n("activeDays"),
      points: n("points"), note: draft.note || undefined,
    });
    if (!parsed.success) return setMsg({ ok: false, text: parsed.error.issues.map((i) => `${i.path.join(".") || "row"}: ${i.message}`).join("; ") });
    setQueue((q) => [...q.filter((x) => !(x.accountId === parsed.data.accountId && x.week === parsed.data.week)), parsed.data as PointsEntry]);
    setDraft(emptyDraft());
    setMsg(undefined);
  }

  async function save() {
    setBusy(true);
    try {
      const r = await postDesk<{ added: number }>("points", queue, idem);
      setMsg({ ok: true, text: `Saved ${r.added} ${r.added === 1 ? "entry" : "entries"} for the week of ${week}.` });
      setQueue([]);
      setIdem(crypto.randomUUID());
      onSaved();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="Log a week" aside="one row per account">
      <div className="grid gap-3 p-3.5">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-[10rem_minmax(0,16rem)_auto]">
          <label className="flex flex-col gap-1 text-2xs text-dim">
            week starting (Monday)
            <input type="date" className="field" value={week} onChange={(e) => setWeek(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-2xs text-dim">
            account
            <select className="field" value={draft.accountId} onChange={(e) => setDraft((d) => ({ ...d, accountId: e.target.value }))}>
              <option value="">choose</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.id}{a.active ? "" : " (blocked)"}</option>)}
            </select>
          </label>
          <div className="col-span-2 flex items-end sm:col-span-1">
            <button type="button" className="btn w-full sm:w-auto" onClick={prefill} disabled={!draft.accountId}>Fill from desk ledger</button>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
          {NUM_FIELDS.map((f) => (
            <label key={f.k} className="flex flex-col gap-1 text-2xs text-dim">
              {f.l}
              <input
                className={`field num ${f.k === "points" ? "border-amber/60" : ""}`}
                type="number"
                inputMode="decimal"
                step={f.step ?? "1"}
                value={draft[f.k]}
                onChange={(e) => setDraft((d) => ({ ...d, [f.k]: e.target.value }))}
              />
            </label>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex min-w-48 flex-1 flex-col gap-1 text-2xs text-dim">
            note (optional)
            <input className="field" value={draft.note} maxLength={200} onChange={(e) => setDraft((d) => ({ ...d, note: e.target.value }))} placeholder="e.g. season 2 multiplier" />
          </label>
          <button type="button" className="btn" onClick={addRow}>Add row</button>
        </div>

        {queue.length > 0 && (
          <div className="scroll-x rounded border border-line">
            <table className="grid-table">
              <thead><tr><th>account</th><th className="r">points</th><th className="r">volume</th><th className="r">fees</th><th className="r">PnL</th><th /></tr></thead>
              <tbody>
                {queue.map((r) => (
                  <tr key={r.accountId}>
                    <td className="num">{r.accountId}</td>
                    <td className="r num">{int(r.points)}</td>
                    <td className="r num">{usdCompact(r.volumeUsd)}</td>
                    <td className="r num">{usd(r.feesUsd)}</td>
                    <td className="r"><Money v={r.pnlUsd} /></td>
                    <td className="r"><button type="button" className="text-2xs text-dim underline hover:text-down" onClick={() => setQueue((q) => q.filter((x) => x !== r))}>Remove</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn btn-primary" disabled={!queue.length || busy} onClick={save}>
            {busy ? "Saving" : queue.length ? `Save ${queue.length} ${queue.length === 1 ? "entry" : "entries"}` : "Save entries"}
          </button>
          {msg && <p role="status" className={`text-xs ${msg.ok ? "text-up" : "text-down"}`}>{msg.text}</p>}
        </div>
      </div>
    </Panel>
  );
}

function RulesCard({ r }: { r: VenuePointsRules }) {
  return (
    <div className="panel p-3.5">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-[650]">{r.venue}</h3>
        <span className={`chip ${r.status === "live" ? "text-up" : "text-dim"}`}>{r.status}</span>
      </div>
      <p className="mt-1 text-2xs text-dim">{r.program}{r.cadence ? ` · ${r.cadence}` : ""}</p>
      {r.drivers.length > 0 && (
        <ul className="mt-2.5 flex flex-col gap-1.5 text-[0.8125rem]">
          {r.drivers.map((d) => (
            <li key={d.driver + d.note}>
              <span className="font-[600]">{d.driver}</span>{" "}
              <span className={`text-2xs ${d.evidence === "verified" ? "text-up" : "text-amber"}`}>{d.weight}, {d.evidence}</span>
              <div className="text-2xs text-dim">{d.note}</div>
            </li>
          ))}
        </ul>
      )}
      {r.caps.length > 0 && <p className="mt-2 text-2xs"><span className="text-amber">Caps:</span> {r.caps.join(" · ")}</p>}
      {r.boosts.length > 0 && (
        <details className="mt-2 text-2xs">
          <summary className="cursor-pointer text-dim">{r.boosts.length} boosts</summary>
          <ul className="mt-1 flex flex-col gap-0.5">{r.boosts.map((b) => <li key={b.name}><span className="font-[600]">{b.name}</span> {b.value}: <span className="text-dim">{b.how}</span></li>)}</ul>
        </details>
      )}
      {r.playbook.length > 0 && <ul className="mt-2 list-disc pl-4 text-2xs text-dim">{r.playbook.map((p) => <li key={p}>{p}</li>)}</ul>}
      {r.source && <a className="mt-2 block text-2xs underline text-faint" href={r.source} target="_blank" rel="noreferrer">source{r.verifiedAt ? ` (checked ${r.verifiedAt})` : ""}</a>}
    </div>
  );
}

function LabCard({ l }: { l: LabVenue }) {
  const weeks = [...l.weeks].reverse();
  const changed = weeks[0]?.flags.some((f) => /formula probably changed|best fit moved|maker multiplier/.test(f));
  return (
    <Panel title={l.venue} aside={changed ? <span className="text-2xs font-[600] text-amber">formula changed this week</span> : <span className="text-2xs text-dim">{weeks.length} week{weeks.length === 1 ? "" : "s"}</span>}>
      <p className="px-3 pt-2 text-[0.8125rem]">{l.verdict}</p>
      <div className="scroll-x">
        <table className="grid-table">
          <thead><tr><th>week</th><th className="r">accts</th><th className="r">pts/$1k</th><th>best formula</th><th className="r">R²</th><th className="r">maker ×</th><th className="r">$ vol per OI-day</th><th className="r">last week&apos;s formula off by</th><th>flags</th></tr></thead>
          <tbody>
            {weeks.map((w) => (
              <tr key={w.week}>
                <td className="num">{w.week}</td>
                <td className="r num text-dim">{w.accounts}</td>
                <td className="r num">{num(w.pointsPer1kVolume, 3)}</td>
                <td>{w.best?.label ?? "-"}</td>
                <td className="r num text-dim">{w.best ? num(w.best.r2, 2) : "-"}</td>
                <td className="r num">{w.makerMultiplier == null ? "-" : num(w.makerMultiplier, 2)}</td>
                <td className="r num">{w.oiWeight == null ? "-" : num(w.oiWeight, 2)}</td>
                <td className="r num text-dim">{w.carryOverErrorPct == null ? "-" : `${num(w.carryOverErrorPct, 0)}%`}</td>
                <td className="max-w-96 text-2xs text-dim">{w.flags.join("; ") || "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function PointsLab() {
  const lab = usePoll<PointsLabResponse>("points/lab", 60_000);
  const [planVenue, setPlanVenue] = useState<string>();
  const plans = lab.data?.plans ?? [];
  const plan = plans.find((p) => p.venue === (planVenue ?? plans[0]?.venue));
  return (
    <section aria-label="Points lab">
      <div className="mb-2 flex items-baseline justify-between">
        <h2 className="text-[0.9375rem] font-[620] [font-stretch:85%]">Points lab</h2>
        <span className="text-2xs text-dim">which formula fits our accounts each week, and what changed</span>
      </div>
      {lab.data?.labs.length ? (
        <div className="grid gap-3">{lab.data.labs.map((l) => <LabCard key={l.venue} l={l} />)}</div>
      ) : (
        <div className="panel"><LoadState loading={lab.loading} error={lab.error} empty emptyText={lab.data?.note ?? "Log a week of points per account to start fitting."} /></div>
      )}
      {plans.length ? (
        <Panel
          title="This week's experiment"
          className="mt-3"
          aside={
            <select aria-label="Plan venue" className="field min-h-7 py-0.5 text-xs" value={plan?.venue} onChange={(e) => setPlanVenue(e.target.value)}>
              {plans.map((p) => <option key={p.venue}>{p.venue}</option>)}
            </select>
          }
        >
          <p className="px-3 pt-2 text-2xs text-dim">Each account changes one thing against base, so each driver shows up straight in the points. Arms rotate weekly across wallets.</p>
          <div className="scroll-x">
            <table className="grid-table">
              <thead><tr><th className="stick">account</th><th>arm</th><th>tests</th><th className="r">volume</th><th className="r">maker</th><th className="r">avg OI</th><th className="r">trades</th><th className="r">days</th></tr></thead>
              <tbody>
                {plan?.arms.map((a) => (
                  <tr key={a.accountId}>
                    <td className="stick num">{a.accountId}</td>
                    <td>{a.label}</td>
                    <td className="text-2xs text-dim">{a.tests}</td>
                    <td className="r num">{usdCompact(a.volumeUsd)}</td>
                    <td className="r num text-dim">{usdCompact(a.makerVolumeUsd)}</td>
                    <td className="r num text-dim">{usdCompact(a.avgOiUsd)}</td>
                    <td className="r num text-dim">{int(a.trades)}</td>
                    <td className="r num text-dim">{a.activeDays}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      ) : null}
    </section>
  );
}

export function Points() {
  const rules = usePoll<PointsRulesResponse>("points/rules", 60_000);
  const points = usePoll<PointsEntry[]>("points", 15_000);
  const model = usePoll<PointsModelResult[]>("points/model", 15_000);
  const rows = useMemo(() => points.data ?? [], [points.data]);
  const [venue, setVenue] = useState("all");
  const weeks = useMemo(() => [...new Set(rows.map((r) => r.week))].sort().reverse(), [rows]);
  const [week, setWeek] = useState<string>();
  const selectedWeek = week ?? weeks[0];
  const venues = useMemo(() => [...new Set(rows.map((r) => r.venue))], [rows]);

  const filtered = rows.filter((r) => venue === "all" || r.venue === venue);
  const byWeek = weeks.map((w) => {
    const xs = filtered.filter((r) => r.week === w);
    const vol = xs.reduce((t, r) => t + r.volumeUsd, 0), pts = xs.reduce((t, r) => t + r.points, 0);
    return { w, n: xs.length, vol, fees: xs.reduce((t, r) => t + r.feesUsd, 0), pnl: xs.reduce((t, r) => t + r.pnlUsd, 0), pts, per1k: vol ? (pts / vol) * 1000 : 0 };
  });
  const detail = filtered.filter((r) => r.week === selectedWeek).sort((a, b) => b.points - a.points);

  const refresh = () => { void points.refresh(); void model.refresh(); };

  return (
    <>
      <PageTitle title="Points">
        <a href="/api/desk/points.csv" download className="btn min-h-8 px-3 text-xs">Download CSV</a>
      </PageTitle>
      <ErrorBanner error={points.data ? points.error : undefined} />

      <div className="grid grid-cols-1 gap-4">
        <section aria-label="Points model by venue">
          <div className="mb-2 flex items-baseline justify-between">
            <h2 className="text-[0.9375rem] font-[620] [font-stretch:85%]">What each venue rewards</h2>
            <span className="text-2xs text-dim">ridge regression on your logged weeks</span>
          </div>
          {model.data?.length ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{model.data.map((m) => <ModelCard key={m.venue} m={m} />)}</div>
          ) : (
            <div className="panel"><LoadState loading={model.loading} error={model.error} empty emptyText="Log at least 4 weeks on a venue to see what drives its points." /></div>
          )}
        </section>

        <PointsLab />

        <section aria-label="Known points rules">
          <div className="mb-2 flex items-baseline justify-between">
            <h2 className="text-[0.9375rem] font-[620] [font-stretch:85%]">Known rules per venue</h2>
            <span className="text-2xs text-dim">from docs (verified) or our guesses</span>
          </div>
          {rules.data?.advice?.length ? (
            <div className="panel mb-3 p-3 text-[0.8125rem]">
              {rules.data.advice.map((a) => <p key={a.accountId}><span className="text-amber">{a.accountId}</span> ({a.venue}): {a.message}</p>)}
            </div>
          ) : null}
          {rules.data?.rules?.length ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{rules.data.rules.filter((r) => r.status !== "unknown").map((r) => <RulesCard key={r.venue} r={r} />)}</div>
          ) : (
            <div className="panel"><LoadState loading={rules.loading} error={rules.error} empty emptyText={rules.data?.note ?? "No rules loaded."} /></div>
          )}
        </section>

        <AddWeek onSaved={refresh} />

        <Panel
          title="Weekly log"
          aside={
            <select aria-label="Venue" className="field min-h-7 py-0.5 text-xs" value={venue} onChange={(e) => setVenue(e.target.value)}>
              <option value="all">all venues</option>
              {venues.map((v) => <option key={v}>{v}</option>)}
            </select>
          }
        >
          {!rows.length ? (
            <LoadState loading={points.loading} error={points.error} empty emptyText="No points logged yet. Add this week's numbers above." />
          ) : (
            <div className="grid lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
              <div className="scroll-x border-b border-line lg:border-r lg:border-b-0">
                <table className="grid-table">
                  <thead><tr><th>week</th><th className="r">rows</th><th className="r">volume</th><th className="r">points</th><th className="r">per $1k</th></tr></thead>
                  <tbody>
                    {byWeek.map((x) => (
                      <tr key={x.w} onClick={() => setWeek(x.w)} className={`cursor-pointer ${x.w === selectedWeek ? "[&>td]:bg-raised" : ""}`}>
                        <td>
                          <button type="button" className={`num text-left ${x.w === selectedWeek ? "text-amber" : ""}`} aria-pressed={x.w === selectedWeek} onClick={() => setWeek(x.w)}>{x.w}</button>
                        </td>
                        <td className="r num text-dim">{x.n}</td>
                        <td className="r num">{usdCompact(x.vol)}</td>
                        <td className="r num">{int(x.pts)}</td>
                        <td className="r num text-dim">{num(x.per1k, 2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="scroll-x max-h-[32rem] overflow-y-auto">
                <table className="grid-table">
                  <thead>
                    <tr>
                      <th className="stick">account</th><th>venue</th><th className="r">points</th><th className="r">volume</th><th className="r">maker</th>
                      <th className="r">avg OI</th><th className="r">fees</th><th className="r">PnL</th><th className="r">trades</th><th className="r">days</th><th>note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.map((r) => (
                      <tr key={`${r.week}${r.accountId}${r.points}`}>
                        <td className="stick num">{r.accountId}</td>
                        <td className="text-dim">{r.venue}</td>
                        <td className="r num font-[600]">{int(r.points)}</td>
                        <td className="r num">{usdCompact(r.volumeUsd)}</td>
                        <td className="r num text-dim">{usdCompact(r.makerVolumeUsd)}</td>
                        <td className="r num text-dim">{usdCompact(r.avgOpenInterestUsd)}</td>
                        <td className="r num">{usd(r.feesUsd)}</td>
                        <td className="r"><Money v={r.pnlUsd} /></td>
                        <td className="r num text-dim">{int(r.tradeCount)}</td>
                        <td className="r num text-dim">{r.activeDays}</td>
                        <td className="max-w-48 truncate text-2xs text-dim">{r.note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}
