"use client";

import { useState } from "react";
import { useDesk } from "@/components/desk-provider";
import { ErrorBanner, LoadState, ModeTag, PageTitle, Panel } from "@/components/ui";
import { useNow } from "@/lib/client";
import { ago, bps, num, pct, px, rateH, tone, usdCompact } from "@/lib/format";
import type { FundingArbOpportunity } from "@/lib/types";

type Filter = "all" | "actionable" | "profit" | "points";

function Leg({ venue, hourly, interval }: { venue: string; hourly: number; interval: number }) {
  return (
    <div className="leading-tight">
      <div className="flex items-center gap-1.5">
        <span>{venue}</span>
        <span className="chip" title={`settles every ${interval}h`}>{interval}h</span>
      </div>
      <div className={`num text-xs ${tone(hourly)}`} title={`raw ${rateH(hourly * interval)} per ${interval}h settlement`}>
        {rateH(hourly)}<span className="text-faint">/h</span>
      </div>
    </div>
  );
}

function Realized({ v, snap }: { v?: number; snap: number }) {
  if (v === undefined) return <span className="text-faint" title="Less than half the window observed">{"–"}</span>;
  const low = v < snap * 0.5;
  return <span className={`num ${low ? "text-amber" : tone(v)}`}>{rateH(v)}</span>;
}

function FundingTable({ rows }: { rows: FundingArbOpportunity[] }) {
  return (
    <div className="scroll-x max-h-[70vh] overflow-y-auto">
      <table className="grid-table">
        <thead>
          <tr>
            <th className="stick">symbol</th>
            <th>short leg (paid)</th>
            <th>long leg</th>
            <th className="r" title="Interval-normalized, per hour">spread now</th>
            <th className="r">realized 24h</th>
            <th className="r">realized 7d</th>
            <th className="r" title="Taker fees + bid/ask + slippage, open and close, both legs">cost bps</th>
            <th className="r">net APR</th>
            <th className="r">breakeven</th>
            <th className="r" title="Short-leg premium over long leg; negative hurts entry">basis bps</th>
            <th>mode</th>
            <th>flags</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((o) => (
            <tr key={`${o.symbol}:${o.shortVenue}:${o.longVenue}`}>
              <td className="stick font-[650]">{o.symbol}</td>
              <td><Leg venue={o.shortVenue} hourly={o.shortFundingHourly} interval={o.shortIntervalHours} /></td>
              <td><Leg venue={o.longVenue} hourly={o.longFundingHourly} interval={o.longIntervalHours} /></td>
              <td className={`r num ${tone(o.spreadHourly)}`}>{rateH(o.spreadHourly)}</td>
              <td className="r"><Realized v={o.realized24hHourly} snap={o.spreadHourly} /></td>
              <td className="r"><Realized v={o.realized7dHourly} snap={o.spreadHourly} /></td>
              <td className="r num" title={`fees ${num(o.feeCostFrac * 1e4, 1)} + execution ${num(o.execCostFrac * 1e4, 1)} bps`}>
                {num((o.feeCostFrac + o.execCostFrac) * 1e4, 1)}
              </td>
              <td className={`r num font-[600] ${tone(o.netApr)}`}>{pct(o.netApr)}</td>
              <td className="r num">{o.breakevenHours == null || !Number.isFinite(o.breakevenHours) ? "never" : `${num(o.breakevenHours, 1)}h`}</td>
              <td className={`r num ${o.basisBps <= -15 ? "text-down" : "text-dim"}`}>{bps(o.basisBps)}</td>
              <td><ModeTag mode={o.mode} /></td>
              <td className="max-w-72 whitespace-normal">
                <div className="flex flex-wrap gap-1">
                  {o.pointsEligible && <span className="chip">farmed venue</span>}
                  {o.flags.map((f) => (
                    <span key={f} className={`chip ${f.startsWith("snapshot") || f.startsWith("thin") || f.startsWith("market") ? "border-amber/50 text-amber" : ""}`}>{f}</span>
                  ))}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Opportunities() {
  const { data, error, loading } = useDesk();
  const now = useNow();
  const [filter, setFilter] = useState<Filter>("all");

  const funding = (data?.fundingOpps ?? []).filter((o) =>
    filter === "all" ? true : filter === "actionable" ? o.mode !== null : o.mode === filter,
  );
  const spreadOf = (symbol: string, s: string, l: string) => data?.fundingOpps.find((o) => o.symbol === symbol && o.shortVenue === s && o.longVenue === l);

  return (
    <>
      <PageTitle title="Opportunities">Rates are per hour after normalizing each venue&apos;s settlement interval</PageTitle>
      <ErrorBanner error={data ? error : undefined} />
      <div className="grid grid-cols-1 gap-4">
        <Panel
          title="Funding arb"
          aside={
            <div role="group" aria-label="Filter" className="flex gap-1">
              {(["all", "actionable", "profit", "points"] as Filter[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={filter === f}
                  onClick={() => setFilter(f)}
                  className={`rounded-[3px] border px-2 py-1 text-2xs ${filter === f ? "border-amber/70 text-amber" : "border-line-strong text-dim hover:text-text"}`}
                >
                  {f}
                </button>
              ))}
            </div>
          }
        >
          {funding.length ? <FundingTable rows={funding} /> : <LoadState loading={loading} error={error} empty emptyText={filter === "all" ? "No cross-venue funding spreads right now." : `No ${filter} opportunities right now.`} />}
          <p className="border-t border-line px-3.5 py-2 text-2xs leading-relaxed text-dim">
            Ranked on the lower of the current spread and the realized 24h spread. Amber realized values are under half the snapshot (a spike).
            Net APR assumes a 72h hold and subtracts fees plus bid/ask and slippage at the configured leg size.
          </p>
        </Panel>

        <Panel title="Spread arb" aside={`${data?.spreadOpps.length ?? 0} gaps`}>
          {data?.spreadOpps.length ? (
            <div className="scroll-x">
              <table className="grid-table">
                <thead>
                  <tr>
                    <th className="stick">symbol</th><th>buy on</th><th>sell on</th>
                    <th className="r">gross bps</th><th className="r">fees bps</th><th className="r">net bps</th><th className="r">top-of-book size</th><th>mode</th>
                  </tr>
                </thead>
                <tbody>
                  {data.spreadOpps.map((o) => (
                    <tr key={`${o.symbol}:${o.buyVenue}:${o.sellVenue}`}>
                      <td className="stick font-[650]">{o.symbol}</td>
                      <td>{o.buyVenue} <span className="num text-xs text-dim">@ {px(o.buyPx)}</span></td>
                      <td>{o.sellVenue} <span className="num text-xs text-dim">@ {px(o.sellPx)}</span></td>
                      <td className={`r num ${tone(o.grossBps)}`}>{bps(o.grossBps, 2)}</td>
                      <td className="r num text-dim">{num(o.feeBps, 1)}</td>
                      <td className={`r num font-[600] ${tone(o.netBps)}`}>{bps(o.netBps, 2)}</td>
                      <td className="r num">{num(o.maxSizeBase, o.buyPx > 100 ? 4 : 1)} <span className="text-faint">({usdCompact(o.maxSizeBase * o.buyPx)})</span></td>
                      <td><ModeTag mode={o.mode} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <LoadState loading={loading} error={error} empty emptyText="No crossed books or points-eligible gaps right now." />
          )}
        </Panel>

        <Panel title="Open pairs" aside={`${(data?.fundingPairs.length ?? 0) + (data?.spreadPairs.length ?? 0)} open`}>
          {data && data.fundingPairs.length + data.spreadPairs.length > 0 ? (
            <div className="scroll-x">
              <table className="grid-table">
                <thead>
                  <tr><th className="stick">symbol</th><th>kind</th><th>short / sell</th><th>long / buy</th><th className="r">spread now</th><th className="r">open for</th></tr>
                </thead>
                <tbody>
                  {data.fundingPairs.map((p) => {
                    const o = spreadOf(p.symbol, p.shortVenue, p.longVenue);
                    return (
                      <tr key={`f${p.symbol}${p.shortAcct}`}>
                        <td className="stick font-[650]">{p.symbol}</td>
                        <td><span className="chip">funding</span></td>
                        <td className="num text-xs">{p.shortAcct}</td>
                        <td className="num text-xs">{p.longAcct}</td>
                        <td className={`r num ${o ? tone(o.spreadHourly) : "text-dim"}`}>{o ? rateH(o.spreadHourly) : "flipped"}</td>
                        <td className="r num">{ago(p.openedAt, now)}</td>
                      </tr>
                    );
                  })}
                  {data.spreadPairs.map((p) => (
                    <tr key={`s${p.symbol}${p.buyAcct}`}>
                      <td className="stick font-[650]">{p.symbol}</td>
                      <td><span className="chip">spread</span></td>
                      <td className="num text-xs">{p.sellAcct}</td>
                      <td className="num text-xs">{p.buyAcct}</td>
                      <td className="r text-faint">{"–"}</td>
                      <td className="r num">{ago(p.openedAt, now)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <LoadState loading={loading} error={error} empty={true} emptyText="No open pairs. Funding and spread pairs appear here once both legs fill." />
          )}
        </Panel>
      </div>
    </>
  );
}
