"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useDesk } from "@/components/desk-provider";
import { byVenuePriority, ModeChip } from "@/components/mode";
import { ErrorBanner, LoadState, Money, PageTitle, Panel } from "@/components/ui";
import { int, num, strategyLabel, toneUsd, usd, usdCompact, usdSigned } from "@/lib/format";
import type { AccountRow } from "@/lib/types";

type Metric = "day" | "net" | "points" | "cpp";

const net = (a: AccountRow) => a.realizedPnlUsd + a.unrealizedPnlUsd + a.fundingUsd - a.feesUsd;
const STRAT_SHORT: Record<string, string> = { funding_arb: "FA", spread_arb: "SA", market_making: "MM", fsvo: "FSVZO" };

/** Cost per point: negative = the desk was paid to farm. */
const cpp = (v: number | null) => (v === null ? "–" : `${usdSigned(v)}`);

function cellTone(a: AccountRow, metric: Metric) {
  if (!a.active) return "";
  const v = metric === "day" ? a.dayPnlUsd : metric === "net" ? net(a) : metric === "cpp" ? -(a.costPerPoint ?? 0) : 0;
  if (Math.abs(v) < 0.005) return "";
  return v > 0 ? "bg-up/[0.07]" : "bg-down/[0.08]";
}

function Cell({ a, metric }: { a: AccountRow; metric: Metric }) {
  const big =
    metric === "day" ? <Money v={a.dayPnlUsd} /> :
    metric === "net" ? <Money v={net(a)} /> :
    metric === "points" ? <span className="num">{a.pointsWeek === null ? "–" : int(a.pointsWeek)}</span> :
    <span className={`num ${a.costPerPoint === null ? "text-faint" : toneUsd(-a.costPerPoint)}`}>{cpp(a.costPerPoint)}</span>;
  return (
    <Link
      href={`/wallets/${a.wallet}#${a.venue}`}
      className={`block h-full min-w-[8.5rem] px-2.5 py-2 hover:bg-raised ${cellTone(a, metric)} ${a.active ? "" : "opacity-60"}`}
      title={a.active ? `${a.id}: ${strategyLabel[a.strategy]}` : `${a.id}: ${a.blockedReason}`}
    >
      <div className="flex items-center justify-between gap-1.5">
        <span className="text-2xs font-[600] text-text">{STRAT_SHORT[a.strategy]}{a.variant.timeframe ? <span className="font-normal text-faint"> {a.variant.timeframe}</span> : null}</span>
        <ModeChip a={a} />
      </div>
      {a.active ? (
        <>
          <div className="mt-1 text-[0.875rem]">{big}</div>
          <div className="mt-0.5 flex justify-between gap-2 text-2xs text-dim">
            <span className="num" title="equity (capital + net PnL)">{usd(a.equityUsd)}</span>
            <span title="open positions">{a.positions.length ? `${a.positions.length} pos` : "flat"}</span>
          </div>
          <div className="flex justify-between gap-2 text-2xs text-faint">
            <span title="points this week">{a.pointsWeek === null ? "no pts" : `${int(a.pointsWeek)} pts`}</span>
            <span title="cost per point">{a.costPerPoint === null ? "" : `${cpp(a.costPerPoint)}/pt`}</span>
          </div>
        </>
      ) : (
        <div className="mt-1 line-clamp-2 whitespace-normal text-2xs text-amber">{a.blockedReason}</div>
      )}
    </Link>
  );
}

export function Wallets() {
  const { data, error, loading } = useDesk();
  const [metric, setMetric] = useState<Metric>("day");
  const accounts = useMemo(() => data?.accounts ?? [], [data]);
  const wallets = useMemo(() => [...new Set(accounts.map((a) => a.wallet))].sort(), [accounts]);
  const venues = useMemo(() => [...new Set(accounts.map((a) => a.venue))].sort(byVenuePriority), [accounts]);
  const at = useMemo(() => new Map(accounts.map((a) => [`${a.wallet}:${a.venue}`, a])), [accounts]);

  const sumBy = (xs: AccountRow[]) => ({
    day: xs.reduce((s, a) => s + a.dayPnlUsd, 0),
    net: xs.reduce((s, a) => s + net(a), 0),
    equity: xs.filter((a) => a.active).reduce((s, a) => s + a.equityUsd, 0),
    points: xs.reduce((s, a) => s + (a.pointsWeek ?? 0), 0),
    active: xs.filter((a) => a.active).length,
  });
  const totalsLine = (t: ReturnType<typeof sumBy>) =>
    metric === "points" ? <span className="num">{int(t.points)}</span> : metric === "cpp" ? <span className="num text-dim">{t.points ? cpp(-t.net / t.points) : "–"}</span> : <Money v={metric === "day" ? t.day : t.net} />;
  const all = sumBy(accounts);

  return (
    <>
      <PageTitle title="Wallets">
        {accounts.length ? `${wallets.length} wallets × ${venues.length} venues · ${all.active} trading · equity ${usdCompact(all.equity)}` : null}
      </PageTitle>
      <ErrorBanner error={data ? error : undefined} />

      <Panel
        title="Wallet × venue"
        aside={
          <div role="radiogroup" aria-label="Main number in each cell" className="flex gap-1">
            {([["day", "today's PnL"], ["net", "net PnL"], ["points", "points / wk"], ["cpp", "$ / point"]] as const).map(([k, l]) => (
              <button key={k} type="button" role="radio" aria-checked={metric === k} onClick={() => setMetric(k)} className={`chip ${metric === k ? "border-amber text-amber" : "hover:text-text"}`}>
                {l}
              </button>
            ))}
          </div>
        }
      >
        {!accounts.length ? (
          <LoadState loading={loading} error={error} empty emptyText="No accounts yet. Run npm run accounts:generate in the worker." />
        ) : (
          <div className="scroll-x">
            <table className="grid-table">
              <thead>
                <tr>
                  <th className="stick">wallet</th>
                  {venues.map((v) => {
                    const vs = data?.venues?.find((x) => x.id === v);
                    return (
                      <th key={v}>
                        <div className="text-text">{v}</div>
                        <div className="text-2xs font-normal text-faint">
                          {!vs?.hasAdapter ? "no adapter" : !vs.enabled ? "switched off" : `${sumBy(accounts.filter((a) => a.venue === v)).active}/${vs.maxAccounts} cap`}
                          {vs?.liveEnabled ? <span className="text-hot"> · live on</span> : null}
                        </div>
                      </th>
                    );
                  })}
                  <th className="r">wallet total</th>
                </tr>
              </thead>
              <tbody>
                {wallets.map((w) => {
                  const xs = accounts.filter((a) => a.wallet === w);
                  const t = sumBy(xs);
                  return (
                    <tr key={w}>
                      <td className="stick">
                        <Link href={`/wallets/${w}`} className="num font-[650] uppercase underline-offset-2 hover:underline">{w}</Link>
                        <div className="text-2xs text-faint">{t.active} trading</div>
                      </td>
                      {venues.map((v) => {
                        const a = at.get(`${w}:${v}`);
                        return <td key={v} className="!p-0 align-top">{a ? <Cell a={a} metric={metric} /> : <span className="block px-2.5 py-2 text-faint">–</span>}</td>;
                      })}
                      <td className="r">
                        <div>{totalsLine(t)}</div>
                        <div className="num text-2xs text-dim">{usd(t.equity)}</div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td className="stick px-2.5 py-2 text-xs text-dim">venue total</td>
                  {venues.map((v) => <td key={v} className="px-2.5 py-2">{totalsLine(sumBy(accounts.filter((a) => a.venue === v)))}</td>)}
                  <td className="r px-2.5 py-2 font-[600]">{totalsLine(all)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        <p className="border-t border-line px-3.5 py-2.5 text-2xs leading-relaxed text-faint">
          Each cell: strategy, mode (testnet/live show <span className="text-dim">→ paper</span> until their milestone ships), the selected number, equity
          (capital + net PnL), open positions, points entered this week and cost per point (net trading cost ÷ points; negative means the desk was paid to farm).
          Optimisation score arrives with the optimiser in milestone 3. Paper results only: {num(all.active, 0)} accounts trade on the paper ledger.
        </p>
      </Panel>
    </>
  );
}
