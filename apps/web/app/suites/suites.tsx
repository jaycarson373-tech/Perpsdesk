"use client";

import { useMemo, useState } from "react";
import { useDesk } from "@/components/desk-provider";
import { ErrorBanner, LoadState, Money, PageTitle, Panel } from "@/components/ui";
import { useNow } from "@/lib/client";
import { ago, int, strategyLabel, toneUsd, usd, usdCompact } from "@/lib/format";
import type { AccountRow } from "@/lib/types";

/**
 * Suites: the desk as products. Each suite (Vesper-style MM, Atoma-style funding, the RWA / Robinhood hedged-volume
 * suite, FSVO, spread arb) with what the volume cost: $ per $1M (negative = we got paid), plus every account, every
 * open hedge, and the cheapest volume on the board right now.
 */

const net = (a: AccountRow) => a.equityUsd - a.capitalUsd;
const suiteOf = (a: AccountRow) => a.suite ?? strategyLabel[a.strategy] ?? a.strategy;

interface Agg { n: number; live: number; cap: number; eq: number; pnl: number; fees: number; funding: number; vol: number; maker: number; oi: number; pts: number; losers: number }
function agg(rows: AccountRow[]): Agg {
  const g: Agg = { n: 0, live: 0, cap: 0, eq: 0, pnl: 0, fees: 0, funding: 0, vol: 0, maker: 0, oi: 0, pts: 0, losers: 0 };
  for (const a of rows) {
    g.n++; g.live += a.active ? 1 : 0; g.cap += a.capitalUsd; g.eq += a.equityUsd; g.pnl += net(a); g.fees += a.feesUsd; g.funding += a.fundingUsd;
    g.vol += a.volumeUsd; g.maker += a.makerVolumeUsd; g.oi += a.notionalUsd; g.pts += a.pointsWeek ?? 0; g.losers += net(a) < -0.005 ? 1 : 0;
  }
  return g;
}

/** $ per $1M of volume: positive = it cost us, negative = earned. */
const per1m = (g: Agg) => (g.vol > 0 ? (-g.pnl / g.vol) * 1e6 : null);

function CostPer1m({ g, big = false }: { g: Agg; big?: boolean }) {
  const c = per1m(g);
  if (c === null) return <span className="num text-faint">–</span>;
  const earn = c < 0;
  return (
    <span className={`num ${big ? "text-2xl" : ""} ${earn ? "text-up" : c <= 50 ? "text-amber" : "text-down"}`}>
      {earn ? `earn ${usd(-c)}` : usd(c)}
    </span>
  );
}

function SuiteCard({ name, g, active, onPick }: { name: string; g: Agg; active: boolean; onPick: () => void }) {
  return (
    <button type="button" onClick={onPick} aria-pressed={active}
      className={`panel min-w-0 p-3.5 text-left hover:bg-raised ${active ? "outline outline-1 -outline-offset-1 outline-amber" : ""}`}>
      <div className="text-xs font-[600] text-text">{name}</div>
      <div className="mt-2 text-2xs text-dim">per $1M volume</div>
      <CostPer1m g={g} big />
      <dl className="mt-3 grid grid-cols-3 gap-x-3 gap-y-1.5 text-2xs text-dim">
        <div><dt>accounts</dt><dd className="num text-xs text-text">{g.live}<span className="text-faint"> / {g.n}</span></dd></div>
        <div><dt>volume</dt><dd className="num text-xs text-text">{usdCompact(g.vol)}</dd></div>
        <div><dt>PnL</dt><dd><Money v={g.pnl} className="text-xs" /></dd></div>
        <div><dt>equity</dt><dd className="num text-xs text-text">{usdCompact(g.eq)}</dd></div>
        <div><dt>open interest</dt><dd className="num text-xs text-text">{usdCompact(g.oi)}</dd></div>
        <div><dt>maker</dt><dd className="num text-xs text-text">{g.vol ? `${Math.round((g.maker / g.vol) * 100)}%` : "–"}</dd></div>
        <div><dt>fees</dt><dd className="num text-xs text-text">{usd(g.fees)}</dd></div>
        <div><dt>funding</dt><dd><Money v={g.funding} className="text-xs" /></dd></div>
        <div><dt>losing</dt><dd className="num text-xs text-text">{g.losers}</dd></div>
      </dl>
      <div className="mt-2 text-2xs text-dim">points this week <span className="num text-text">{g.pts ? int(g.pts) : "–"}</span>{g.pts ? <> · cost/point <span className={`num ${toneUsd(g.pnl)}`}>{usd(-g.pnl / g.pts)}</span></> : null}</div>
    </button>
  );
}

export function Suites() {
  const { data, error, loading } = useDesk();
  const now = useNow();
  const [pick, setPick] = useState<string | null>(null);
  const [groupBy, setGroupBy] = useState<"setup" | "venue" | "wallet">("setup");
  const accounts = useMemo(() => data?.accounts ?? [], [data]);
  const suites = useMemo(() => {
    const m = new Map<string, AccountRow[]>();
    for (const a of accounts) (m.get(suiteOf(a)) ?? m.set(suiteOf(a), []).get(suiteOf(a))!).push(a);
    return [...m.entries()].map(([name, rows]) => ({ name, rows, g: agg(rows) })).sort((x, y) => (per1m(x.g) ?? 1e9) - (per1m(y.g) ?? 1e9));
  }, [accounts]);
  const all = agg(accounts);
  const rows = pick ? accounts.filter((a) => suiteOf(a) === pick) : accounts;
  const groups = useMemo(() => {
    const m = new Map<string, AccountRow[]>();
    const key = (a: AccountRow) => (groupBy === "venue" ? a.venue : groupBy === "wallet" ? a.wallet : a.setup ?? a.strategy);
    for (const a of rows) (m.get(key(a)) ?? m.set(key(a), []).get(key(a))!).push(a);
    return [...m.entries()].map(([k, xs]) => ({ k, xs, g: agg(xs) })).sort((x, y) => (per1m(x.g) ?? 1e9) - (per1m(y.g) ?? 1e9));
  }, [rows, groupBy]);
  const pairs = data?.hedgedPairs ?? [], pending = data?.hedgedPending ?? [], opps = data?.hedgedOpps ?? [];

  return (
    <>
      <PageTitle title="Suites">{accounts.length ? `${all.live} of ${all.n} accounts trading` : null}</PageTitle>
      <ErrorBanner error={data ? error : undefined} />
      {!accounts.length ? (
        <LoadState loading={loading} error={error} empty emptyText="No accounts yet. Run npm run paper:grid in the worker." />
      ) : (
        <>
          <section aria-label="Desk totals" className="panel mb-4 grid grid-cols-2 gap-px overflow-hidden bg-line sm:grid-cols-3 lg:grid-cols-6">
            {[
              ["cost per $1M", <CostPer1m key="c" g={all} />],
              ["volume", <span key="v" className="num">{usdCompact(all.vol)}</span>],
              ["net PnL", <Money key="p" v={all.pnl} />],
              ["open interest", <span key="o" className="num">{usdCompact(all.oi)}</span>],
              ["hedges open", <span key="h" className="num">{pairs.length}<span className="text-faint"> + {pending.length} resting</span></span>],
              ["maker share", <span key="m" className="num">{all.vol ? `${Math.round((all.maker / all.vol) * 100)}%` : "–"}</span>],
            ].map(([l, v]) => (
              <div key={String(l)} className="bg-panel px-3.5 py-3"><div className="text-2xs text-dim">{l}</div><div className="mt-1 text-base">{v}</div></div>
            ))}
          </section>

          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {suites.map((s) => <SuiteCard key={s.name} name={s.name} g={s.g} active={pick === s.name} onPick={() => setPick(pick === s.name ? null : s.name)} />)}
          </div>

          <Panel title={`${pick ?? "All suites"}: by ${groupBy}`} aside={
            <span className="inline-flex gap-1">{(["setup", "venue", "wallet"] as const).map((k) => (
              <button key={k} type="button" onClick={() => setGroupBy(k)} aria-pressed={groupBy === k} className={`chip ${groupBy === k ? "border-amber text-amber" : ""}`}>{k}</button>
            ))}</span>
          } className="mb-4">
            <div className="scroll-x max-h-[60vh] overflow-y-auto">
              <table className="grid-table">
                <thead><tr><th className="stick">{groupBy}</th><th className="r">accts</th><th className="r">per $1M</th><th className="r">PnL</th><th className="r">volume</th><th className="r">maker</th><th className="r">fees</th><th className="r">funding</th><th className="r">OI</th><th className="r">points wk</th><th className="r">losing</th></tr></thead>
                <tbody>
                  {groups.map(({ k, g }) => (
                    <tr key={k}>
                      <td className="stick whitespace-normal">{k}</td>
                      <td className="r num">{g.live}/{g.n}</td>
                      <td className="r"><CostPer1m g={g} /></td>
                      <td className="r"><Money v={g.pnl} /></td>
                      <td className="r num">{usdCompact(g.vol)}</td>
                      <td className="r num text-dim">{g.vol ? `${Math.round((g.maker / g.vol) * 100)}%` : "–"}</td>
                      <td className="r num">{usd(g.fees)}</td>
                      <td className="r"><Money v={g.funding} /></td>
                      <td className="r num">{usdCompact(g.oi)}</td>
                      <td className="r num">{g.pts ? int(g.pts) : "–"}</td>
                      <td className="r num">{g.losers}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Panel title="Open hedges" aside={`${pairs.length} open, ${pending.length} resting`}>
              {!pairs.length && !pending.length ? <p className="px-3.5 py-6 text-center text-[0.8125rem] text-dim">No hedged-volume pairs open.</p> : (
                <div className="scroll-x"><table className="grid-table">
                  <thead><tr><th>coin</th><th>long</th><th>short</th><th>style</th><th className="r">est per $1M</th><th className="r">held</th></tr></thead>
                  <tbody>
                    {pending.map((p) => (
                      <tr key={`p-${p.longAcct}-${p.shortAcct}-${p.symbol}`} className="text-dim">
                        <td>{p.symbol}</td><td className="num">{p.longAcct}</td><td className="num">{p.shortAcct}</td>
                        <td>{p.phase === "open" ? "opening" : "closing"}, maker {p.makerLeg}</td><td className="r num">{usd(p.estCostPer1m)}</td><td className="r num">{ago(p.placedAt, now)}</td>
                      </tr>
                    ))}
                    {pairs.map((p) => (
                      <tr key={`${p.longAcct}-${p.shortAcct}-${p.symbol}`}>
                        <td>{p.symbol}</td><td className="num">{p.longAcct}</td><td className="num">{p.shortAcct}</td>
                        <td>{p.entry === "basis" ? `basis +${(p.entryExcessBps ?? 0).toFixed(1)}bp, ` : ""}{p.style}{p.makerLeg ? ` (maker ${p.makerLeg})` : ""}</td><td className={`r num ${p.estCostPer1m < 0 ? "text-up" : ""}`}>{p.estCostPer1m < 0 ? `earn ${usd(-p.estCostPer1m)}` : usd(p.estCostPer1m)}</td><td className="r num">{ago(p.openedAt, now)} / {p.holdMin}m</td>
                      </tr>
                    ))}
                  </tbody>
                </table></div>
              )}
            </Panel>
            <Panel title="Cheapest volume right now" aside="hedged, per $1M at 1h hold; gap edge = stretch over normal">
              {!opps.length ? <p className="px-3.5 py-6 text-center text-[0.8125rem] text-dim">No hedged-volume accounts running, or no pair qualifies.</p> : (
                <div className="scroll-x max-h-[50vh] overflow-y-auto"><table className="grid-table">
                  <thead><tr><th>coin</th><th>long / short</th><th>style</th><th className="r">per $1M</th><th className="r">gap edge bp</th><th className="r">fees bp</th><th className="r">spread bp</th><th className="r">funding bp</th></tr></thead>
                  <tbody>
                    {opps.map((o) => (
                      <tr key={`${o.symbol}-${o.longVenue}-${o.shortVenue}-${o.style}-${o.makerLeg ?? ""}`}>
                        <td>{o.symbol}{o.rwa ? <span className="text-faint"> rwa</span> : null}</td>
                        <td>{o.longVenue} / {o.shortVenue}</td>
                        <td>{o.style}{o.makerLeg ? ` (maker ${o.makerLeg})` : ""}</td>
                        <td className={`r num ${o.costPer1m < 0 ? "text-up" : o.costPer1m <= 50 ? "text-amber" : "text-down"}`}>{o.costPer1m < 0 ? `earn ${usd(-o.costPer1m)}` : usd(o.costPer1m)}</td>
                        <td className={`r num ${(o.excessBps ?? 0) > 0 ? "text-up" : "text-dim"}`}>{o.excessBps === undefined ? "–" : o.excessBps.toFixed(1)}</td><td className="r num">{o.feeBps.toFixed(2)}</td><td className="r num">{o.spreadBps.toFixed(2)}</td><td className="r num">{o.fundingBps.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table></div>
              )}
            </Panel>
          </div>
        </>
      )}
    </>
  );
}
