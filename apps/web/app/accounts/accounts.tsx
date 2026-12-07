"use client";

import { useMemo, useState } from "react";
import { useDesk } from "@/components/desk-provider";
import { ErrorBanner, LoadState, Money, PageTitle, Panel } from "@/components/ui";
import { num, px, strategyLabel, usd, usdCompact } from "@/lib/format";
import { STRATEGIES, type AccountRow } from "@/lib/types";

type Status = "all" | "active" | "blocked";
type Sort = "net" | "volume" | "fees" | "id";

const net = (a: AccountRow) => a.realizedPnlUsd + a.unrealizedPnlUsd + a.fundingUsd - a.feesUsd;

function variantText(a: AccountRow) {
  const v = a.variant;
  const parts = [v.timeframe ? `tf ${v.timeframe}` : null, v.orderStyle, `${v.leverage}x`, `$${v.sizeUsd}`].filter(Boolean);
  return parts.join(" / ");
}

function Positions({ a }: { a: AccountRow }) {
  if (!a.positions.length) return <span className="text-faint">flat</span>;
  return (
    <div className="flex flex-wrap gap-1 md:min-w-[19rem]">
      {a.positions.map((p) => (
        <span key={p.symbol} className={`chip num ${p.sizeBase > 0 ? "border-up/40 text-up" : "border-down/40 text-down"}`} title={`avg ${px(p.avgPx)}`}>
          {p.sizeBase > 0 ? "L" : "S"} {num(Math.abs(p.sizeBase), Math.abs(p.sizeBase) < 1 ? 4 : 2)} {p.symbol}
        </span>
      ))}
    </div>
  );
}

function StatusCell({ a }: { a: AccountRow }) {
  if (a.active) return <span className="inline-flex items-center gap-1.5 text-xs text-up"><span aria-hidden className="size-1.5 rounded-full bg-up" />trading</span>;
  return (
    <span className="inline-flex items-start gap-1.5 text-xs text-amber">
      <span aria-hidden className="mt-1 size-1.5 shrink-0 rounded-[1px] bg-amber" />
      <span className="whitespace-normal">blocked: {a.blockedReason ?? "unknown"}</span>
    </span>
  );
}

function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: { v: string; l: string }[] }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-2xs text-dim">
      {label}
      <select className="field" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
      </select>
    </label>
  );
}

export function Accounts() {
  const { data, error, loading } = useDesk();
  const [wallet, setWallet] = useState("all");
  const [venue, setVenue] = useState("all");
  const [strategy, setStrategy] = useState("all");
  const [status, setStatus] = useState<Status>("all");
  const [sort, setSort] = useState<Sort>("net");
  const [q, setQ] = useState("");

  const accounts = useMemo(() => data?.accounts ?? [], [data]);
  const wallets = useMemo(() => [...new Set(accounts.map((a) => a.wallet))].sort(), [accounts]);
  const venues = useMemo(() => [...new Set(accounts.map((a) => a.venue))], [accounts]);

  const rows = accounts
    .filter((a) => (wallet === "all" || a.wallet === wallet) && (venue === "all" || a.venue === venue) && (strategy === "all" || a.strategy === strategy))
    .filter((a) => (status === "all" ? true : status === "active" ? a.active : !a.active))
    .filter((a) => !q || a.id.toLowerCase().includes(q.toLowerCase()))
    .sort((x, y) => (sort === "id" ? x.id.localeCompare(y.id) : sort === "volume" ? y.volumeUsd - x.volumeUsd : sort === "fees" ? y.feesUsd - x.feesUsd : net(y) - net(x)));

  const sum = (k: (a: AccountRow) => number) => rows.reduce((t, a) => t + k(a), 0);

  return (
    <>
      <PageTitle title="Accounts">{accounts.length ? `${accounts.filter((a) => a.active).length} trading of ${accounts.length} registered` : null}</PageTitle>
      <ErrorBanner error={data ? error : undefined} />

      {venues.length > 0 && (
        <section aria-label="Venue caps" className="mb-4 grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line sm:grid-cols-3 lg:grid-cols-6">
          {venues.map((v) => {
            const xs = accounts.filter((a) => a.venue === v);
            const on = xs.filter((a) => a.active).length;
            const manual = xs.some((a) => a.blockedReason?.startsWith("no adapter"));
            return (
              <button
                key={v}
                type="button"
                onClick={() => setVenue(venue === v ? "all" : v)}
                aria-pressed={venue === v}
                className={`bg-panel px-3 py-2 text-left hover:bg-raised ${venue === v ? "outline outline-1 -outline-offset-1 outline-amber" : ""}`}
              >
                <div className="text-xs text-dim">{v}</div>
                <div className="num mt-0.5">{on}<span className="text-faint"> / {xs.length}</span></div>
                <div className="mt-1 flex h-1 gap-px" aria-hidden>
                  {xs.map((a) => <span key={a.id} className={`flex-1 ${a.active ? "bg-up" : "bg-line-strong"}`} />)}
                </div>
                <div className="mt-1 text-2xs text-faint">{manual ? "manual, no adapter" : on < xs.length ? "capped" : "all trading"}</div>
              </button>
            );
          })}
        </section>
      )}

      <Panel
        title="All accounts"
        aside={`${rows.length} shown`}
      >
        <div className="grid grid-cols-2 gap-2 border-b border-line px-3.5 py-3 sm:grid-cols-3 lg:grid-cols-6">
          <label className="col-span-2 flex flex-col gap-1 text-2xs text-dim sm:col-span-1">
            search id
            <input className="field" value={q} onChange={(e) => setQ(e.target.value)} placeholder="w03-pacifica" inputMode="search" />
          </label>
          <Select label="wallet" value={wallet} onChange={setWallet} options={[{ v: "all", l: "all wallets" }, ...wallets.map((w) => ({ v: w, l: w }))]} />
          <Select label="venue" value={venue} onChange={setVenue} options={[{ v: "all", l: "all venues" }, ...venues.map((v) => ({ v, l: v }))]} />
          <Select label="strategy" value={strategy} onChange={setStrategy} options={[{ v: "all", l: "all strategies" }, ...STRATEGIES.map((s) => ({ v: s, l: strategyLabel[s] }))]} />
          <Select label="status" value={status} onChange={(v) => setStatus(v as Status)} options={[{ v: "all", l: "all" }, { v: "active", l: "trading" }, { v: "blocked", l: "blocked" }]} />
          <Select label="sort by" value={sort} onChange={(v) => setSort(v as Sort)} options={[{ v: "net", l: "net PnL" }, { v: "volume", l: "volume" }, { v: "fees", l: "fees" }, { v: "id", l: "id" }]} />
        </div>

        {!rows.length ? (
          <LoadState loading={loading} error={error} empty emptyText={accounts.length ? "No accounts match these filters." : "No accounts yet. Run npm run accounts:generate in the worker."} />
        ) : (
          <>
            {/* Phone: cards */}
            <ul className="divide-y divide-line md:hidden">
              {rows.map((a) => (
                <li key={a.id} className="px-3.5 py-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="num font-[600]">{a.id}</span>
                    <Money v={net(a)} className="text-sm" />
                  </div>
                  <div className="mt-0.5 text-xs text-dim">{strategyLabel[a.strategy]} <span className="text-faint">{variantText(a)}</span></div>
                  <div className="mt-1.5"><StatusCell a={a} /></div>
                  {a.active && (
                    <dl className="mt-2 grid grid-cols-3 gap-x-3 gap-y-1 text-2xs text-dim">
                      <div><dt>realized</dt><dd><Money v={a.realizedPnlUsd} className="text-xs" /></dd></div>
                      <div><dt>unrealized</dt><dd><Money v={a.unrealizedPnlUsd} className="text-xs" /></dd></div>
                      <div><dt>funding</dt><dd><Money v={a.fundingUsd} className="text-xs" /></dd></div>
                      <div><dt>volume</dt><dd className="num text-xs text-text">{usdCompact(a.volumeUsd)}</dd></div>
                      <div><dt>fees</dt><dd className="num text-xs text-text">{usd(a.feesUsd)}</dd></div>
                      <div><dt>notional</dt><dd className="num text-xs text-text">{usdCompact(a.notionalUsd)}</dd></div>
                    </dl>
                  )}
                  {a.positions.length > 0 && <div className="mt-2"><Positions a={a} /></div>}
                </li>
              ))}
            </ul>

            {/* Desktop: table */}
            <div className="scroll-x hidden max-h-[72vh] overflow-y-auto md:block">
              <table className="grid-table">
                <thead>
                  <tr>
                    <th className="stick">account</th><th>strategy</th><th>status</th>
                    <th className="r">net PnL</th><th className="r">realized</th><th className="r">unrealized</th><th className="r">funding</th>
                    <th className="r">volume</th><th className="r">maker</th><th className="r">fees</th><th className="r">notional</th><th>positions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((a) => (
                    <tr key={a.id} className={a.active ? "" : "text-dim"}>
                      <td className="stick num">{a.id}</td>
                      <td><div>{strategyLabel[a.strategy]}</div><div className="text-2xs text-faint">{variantText(a)}</div></td>
                      <td className="max-w-64"><StatusCell a={a} /></td>
                      <td className="r"><Money v={net(a)} className="font-[600]" /></td>
                      <td className="r"><Money v={a.realizedPnlUsd} /></td>
                      <td className="r"><Money v={a.unrealizedPnlUsd} /></td>
                      <td className="r"><Money v={a.fundingUsd} /></td>
                      <td className="r num">{usdCompact(a.volumeUsd)}</td>
                      <td className="r num text-dim">{a.volumeUsd ? `${Math.round((a.makerVolumeUsd / a.volumeUsd) * 100)}%` : "–"}</td>
                      <td className="r num">{usd(a.feesUsd)}</td>
                      <td className="r num">{usdCompact(a.notionalUsd)}</td>
                      <td className="max-w-80 whitespace-normal"><Positions a={a} /></td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="text-dim">
                    <td className="stick px-2.5 py-2 text-xs">{rows.length} accounts</td><td /><td />
                    <td className="r px-2.5 py-2"><Money v={sum(net)} className="font-[600]" /></td>
                    <td className="r px-2.5 py-2"><Money v={sum((a) => a.realizedPnlUsd)} /></td>
                    <td className="r px-2.5 py-2"><Money v={sum((a) => a.unrealizedPnlUsd)} /></td>
                    <td className="r px-2.5 py-2"><Money v={sum((a) => a.fundingUsd)} /></td>
                    <td className="r num px-2.5 py-2">{usdCompact(sum((a) => a.volumeUsd))}</td>
                    <td />
                    <td className="r num px-2.5 py-2">{usd(sum((a) => a.feesUsd))}</td>
                    <td className="r num px-2.5 py-2">{usdCompact(sum((a) => a.notionalUsd))}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        )}
      </Panel>
    </>
  );
}
