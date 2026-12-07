"use client";

import Link from "next/link";
import { useDesk } from "@/components/desk-provider";
import { KillSwitch } from "@/components/kill-switch";
import { ErrorBanner, LoadState, ModeTag, Money, PageTitle, Panel } from "@/components/ui";
import { useNow } from "@/lib/client";
import { ago, clock, int, pct, strategyLabel, tone, toneUsd, usd, usdCompact, usdSigned } from "@/lib/format";
import { STRATEGIES, type DeskState } from "@/lib/types";

function Equation({ t }: { t: DeskState["totals"] }) {
  const net = t.realizedPnlUsd + t.unrealizedPnlUsd + t.fundingUsd - t.feesUsd;
  const terms: { label: string; v: number; op?: string }[] = [
    { label: "realized", v: t.realizedPnlUsd },
    { label: "unrealized", v: t.unrealizedPnlUsd, op: "+" },
    { label: "funding", v: t.fundingUsd, op: "+" },
    { label: "fees", v: t.feesUsd, op: "−" },
  ];
  return (
    <section aria-label="Totals" className="panel overflow-hidden">
      <div className="grid grid-cols-2 sm:grid-cols-[repeat(4,minmax(0,1fr))_auto] lg:grid-cols-[repeat(4,minmax(0,1fr))_minmax(0,1.3fr)]">
        {terms.map((x) => (
          <div key={x.label} className="relative border-b border-r border-line px-3.5 py-3 sm:border-b-0">
            {x.op && <span aria-hidden className="absolute -left-[0.55rem] top-1/2 z-10 hidden -translate-y-1/2 bg-panel px-0.5 font-mono text-sm text-faint sm:block">{x.op}</span>}
            <div className="text-xs text-dim">{x.label}</div>
            <div className={`num mt-1 text-base md:text-lg ${x.label === "fees" ? (x.v > 0 ? "text-down" : "text-dim") : toneUsd(x.v)}`}>
              {x.label === "fees" ? usd(x.v) : usdSigned(x.v)}
            </div>
          </div>
        ))}
        <div className="relative col-span-2 bg-raised px-4 py-3 sm:col-span-1">
          <span aria-hidden className="absolute -left-[0.55rem] top-1/2 z-10 hidden -translate-y-1/2 bg-raised px-0.5 font-mono text-sm text-faint sm:block">=</span>
          <div className="text-xs text-dim">net PnL</div>
          <div className={`num mt-0.5 text-2xl md:text-[1.75rem] ${toneUsd(net)}`}>{usdSigned(net)}</div>
        </div>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-1 border-t border-line px-3.5 py-2 text-xs text-dim">
        <span>volume <span className="num text-text">{usdCompact(t.volumeUsd)}</span></span>
        <span>accounts trading <span className="num text-text">{t.activeAccounts}</span><span className="num"> / {t.totalAccounts}</span></span>
        <span>fees per $1M volume <span className="num text-text">{t.volumeUsd ? usd((t.feesUsd / t.volumeUsd) * 1e6) : "–"}</span></span>
      </div>
    </section>
  );
}

function EventLine({ e, now }: { e: { ts: number; msg: string }; now: number }) {
  const ok = e.msg.startsWith("✓"), bad = e.msg.startsWith("✗");
  const text = ok || bad ? e.msg.slice(2) : e.msg;
  return (
    <li className="grid grid-cols-[4.25rem_1rem_1fr] items-baseline gap-1 border-b border-line px-3.5 py-1.5 last:border-b-0">
      <time className="num text-2xs text-faint" dateTime={new Date(e.ts).toISOString()} title={`${ago(e.ts, now)} ago`}>{clock(e.ts)}</time>
      <span aria-label={ok ? "filled" : bad ? "blocked" : "info"} className={`font-mono text-xs ${ok ? "text-up" : bad ? "text-down" : "text-amber"}`}>{ok ? "✓" : bad ? "✗" : "•"}</span>
      <span className={`min-w-0 break-words font-mono text-xs leading-relaxed ${bad ? "text-down/90" : "text-text/90"}`}>{text}</span>
    </li>
  );
}

export function Overview() {
  const { data, error, loading } = useDesk();
  const now = useNow();

  return (
    <>
      <PageTitle title="Overview">{data && <>UTC {clock(data.ts)}</>}</PageTitle>
      <ErrorBanner error={data ? error : undefined} />
      {!data ? (
        <div className="panel"><LoadState loading={loading} error={error} empty emptyText="" /></div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          <Equation t={data.totals} />

          {data.mode.killSwitch && (
            <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber/60 bg-amber/10 px-3.5 py-2.5 text-[0.8125rem] text-amber">
              Trading is halted. Strategies open and close nothing until you resume; open positions stay as they are.
              <KillSwitch />
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <Panel title="Desk log" aside={`${data.events.length} latest`}>
              {data.events.length ? (
                <ol className="max-h-[34rem] overflow-y-auto">{data.events.map((e, i) => <EventLine key={`${e.ts}-${i}`} e={e} now={now} />)}</ol>
              ) : (
                <LoadState loading={false} empty emptyText="No fills or signals yet. The log fills as strategies act." />
              )}
            </Panel>

            <div className="grid grid-cols-1 content-start gap-4">
              <Panel title="Errors" aside={Object.keys(data.errors).length ? `${Object.keys(data.errors).length} open` : "none"}>
                {Object.keys(data.errors).length ? (
                  <ul>
                    {Object.entries(data.errors).map(([k, v]) => (
                      <li key={k} className="border-b border-line px-3.5 py-2 last:border-b-0">
                        <div className="text-xs font-[600] text-down">{k}</div>
                        <div className="mt-0.5 break-words font-mono text-2xs text-dim">{v}</div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="px-3.5 py-3 text-[0.8125rem] text-dim">All venues answering.</p>
                )}
              </Panel>

              <Panel title="By strategy" bodyClass="scroll-x">
                <table className="grid-table">
                  <thead><tr><th>strategy</th><th className="r">trading</th><th className="r">net PnL</th><th className="r">volume</th></tr></thead>
                  <tbody>
                    {STRATEGIES.map((s) => {
                      const xs = data.accounts.filter((a) => a.strategy === s);
                      const net = xs.reduce((t, a) => t + a.realizedPnlUsd + a.unrealizedPnlUsd + a.fundingUsd - a.feesUsd, 0);
                      return (
                        <tr key={s}>
                          <td>{strategyLabel[s]}</td>
                          <td className="r num">{xs.filter((a) => a.active).length}<span className="text-faint">/{xs.length}</span></td>
                          <td className="r"><Money v={net} /></td>
                          <td className="r num">{usdCompact(xs.reduce((t, a) => t + a.volumeUsd, 0))}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </Panel>

              <Panel title="Best funding spreads" aside={<Link href="/opportunities" className="underline decoration-line-strong underline-offset-2 hover:text-text">All opportunities</Link>} bodyClass="scroll-x">
                <table className="grid-table">
                  <thead><tr><th>symbol</th><th>short / long</th><th className="r">net APR</th><th>mode</th></tr></thead>
                  <tbody>
                    {data.fundingOpps.slice(0, 5).map((o) => (
                      <tr key={`${o.symbol}${o.shortVenue}${o.longVenue}`}>
                        <td className="font-[600]">{o.symbol}</td>
                        <td className="text-xs text-dim">{o.shortVenue} / {o.longVenue}</td>
                        <td className={`r num ${tone(o.netApr)}`}>{pct(o.netApr)}</td>
                        <td><ModeTag mode={o.mode} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="px-3.5 py-2 text-2xs text-dim">
                  Open pairs: <span className="num text-text">{int(data.fundingPairs.length)}</span> funding, <span className="num text-text">{int(data.spreadPairs.length)}</span> spread
                </p>
              </Panel>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
