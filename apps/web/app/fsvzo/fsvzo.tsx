"use client";

import { useState } from "react";
import { CopyButton } from "@/components/copy";
import { useDesk } from "@/components/desk-provider";
import { ErrorBanner, LoadState, PageTitle, Panel } from "@/components/ui";
import { num, pctPlain } from "@/lib/format";
import { TIMEFRAMES, type FsvoSignal, type Timeframe } from "@/lib/types";

const TF_MIN: Record<Timeframe, number> = { "1m": 1, "3m": 3, "5m": 5, "15m": 15, "30m": 30, "45m": 45, "1h": 60, "2h": 120, "3h": 180, "4h": 240 };
const W1 = Math.sqrt(1);

function Cell({ s, tf }: { s: FsvoSignal; tf: Timeframe }) {
  const style =
    s === "long" ? "bg-up/85 text-ink" : s === "short" ? "bg-down/85 text-ink" : s === "flat" ? "bg-flat/30 text-text" : "bg-[repeating-linear-gradient(135deg,transparent_0_4px,var(--color-line)_4px_5px)] text-faint";
  const text = s === "long" ? "L" : s === "short" ? "S" : s === "flat" ? "F" : "";
  return (
    <td className="p-0.5">
      <div className={`relative grid h-8 min-w-9 place-items-center rounded-[3px] font-mono text-xs font-[600] ${style}`} title={`${tf}: ${s ?? "no fresh signal"}`}>
        {text}
        <span className="sr-only">{s ?? "no signal"}</span>
      </div>
    </td>
  );
}

/** Diverging bar from the center: left = short, right = long. */
function Score({ score }: { score: number }) {
  const w = Math.min(1, Math.abs(score)) * 50;
  return (
    <div className="flex items-center gap-2">
      <div className="relative h-2.5 w-28 rounded-[2px] bg-ink" aria-hidden>
        <span className="absolute inset-y-0 left-1/2 w-px bg-line-strong" />
        <span className={`absolute inset-y-0 rounded-[2px] ${score >= 0 ? "bg-up" : "bg-down"}`} style={score >= 0 ? { left: "50%", width: `${w}%` } : { right: "50%", width: `${w}%` }} />
      </div>
      <span className={`num w-12 text-right ${score > 0.5 ? "text-up" : score < -0.5 ? "text-down" : "text-dim"}`}>{num(score, 2)}</span>
    </div>
  );
}

export function Fsvzo({ webhookUrl }: { webhookUrl?: string }) {
  const { data, error, loading } = useDesk();
  const rows = data?.fsvo ?? [];
  const [tf, setTf] = useState<Timeframe>("5m");
  const [signal, setSignal] = useState<"long" | "short" | "flat">("long");

  const url = webhookUrl ?? "https://<your-worker>.up.railway.app/webhook/tradingview";
  const template = `{"secret":"<TV_WEBHOOK_SECRET>","symbol":"{{ticker}}","timeframe":"${tf}","signal":"${signal}","price":{{close}},"indicator":"FSVZO"}`;
  const curl = `curl -X POST ${url} \\\n  -H 'content-type: application/json' \\\n  -d '{"secret":"<TV_WEBHOOK_SECRET>","symbol":"BINANCE:BTCUSDT.P","timeframe":"${tf}","signal":"${signal}","price":95000}'`;

  return (
    <>
      <PageTitle title="FSVZO signals">Signals older than 3 bars of their timeframe count as missing</PageTitle>
      <ErrorBanner error={data ? error : undefined} />

      <div className="grid grid-cols-1 gap-4">
        <Panel
          title="Signal matrix"
          aside={
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1"><span className="inline-block size-2.5 rounded-[2px] bg-up/85" />L long</span>
              <span className="inline-flex items-center gap-1"><span className="inline-block size-2.5 rounded-[2px] bg-down/85" />S short</span>
              <span className="inline-flex items-center gap-1"><span className="inline-block size-2.5 rounded-[2px] bg-flat/30" />F flat</span>
              <span className="inline-flex items-center gap-1"><span className="inline-block size-2.5 rounded-[2px] border border-line-strong" />no signal</span>
            </span>
          }
        >
          {rows.length ? (
            <div className="scroll-x">
              <table className="grid-table">
                <thead>
                  <tr>
                    <th className="stick">symbol</th>
                    {TIMEFRAMES.map((t) => (
                      <th key={t} className="px-0.5 text-center" title={`weight ${num(Math.sqrt(TF_MIN[t]) / W1, 1)}`}>
                        {t}
                      </th>
                    ))}
                    <th className="pl-4">confluence</th>
                    <th className="r">coverage</th>
                    <th>bot reads</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const dir = r.coverage >= 0.5 ? (r.score > 0.5 ? "long" : r.score < -0.5 ? "short" : "flat") : "flat (low coverage)";
                    return (
                      <tr key={r.symbol}>
                        <td className="stick align-middle font-[650]">
                          {r.symbol}
                          <span className={`num block text-2xs font-normal md:hidden ${r.score > 0.5 ? "text-up" : r.score < -0.5 ? "text-down" : "text-dim"}`}>{num(r.score, 2)}</span>
                        </td>
                        {TIMEFRAMES.map((t) => <Cell key={t} s={r[t]} tf={t} />)}
                        <td className="pl-4 align-middle"><Score score={r.score} /></td>
                        <td className={`r num align-middle ${r.coverage < 0.5 ? "text-amber" : ""}`}>{pctPlain(r.coverage)}</td>
                        <td className={`align-middle text-xs ${dir === "long" ? "text-up" : dir === "short" ? "text-down" : "text-dim"}`}>{dir}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <LoadState loading={loading} error={error} empty emptyText="No FSVZO alerts received yet. Set up the TradingView webhook below." />
          )}
          <p className="border-t border-line px-3.5 py-2 text-2xs leading-relaxed text-dim">
            Confluence is a weighted vote from {"−"}1 (all short) to +1 (all long); longer timeframes weigh more (square root of minutes, 4h = {num(Math.sqrt(240), 1)}x 1m).
            Confluence accounts go long above +0.5 and short below {"−"}0.5 when coverage is at least 50%.
          </p>
        </Panel>

        <Panel title="Connect TradingView" bodyClass="grid grid-cols-1 gap-5 p-3.5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] [&>*]:min-w-0">
          <ol className="grid list-decimal content-start gap-3 pl-5 text-[0.8125rem] leading-relaxed marker:font-mono marker:text-dim">
            <li>Open the chart with the FSVZO indicator on the symbol and timeframe you want to trade.</li>
            <li>Create an alert on the FSVZO long condition. Set expiration to open-ended.</li>
            <li className="min-w-0">
              Under Notifications, turn on Webhook URL and paste:
              <div className="mt-1.5 flex items-start gap-2">
                <code className="code min-w-0 flex-1">{url}</code>
                <CopyButton text={url} />
              </div>
              {!webhookUrl && <p className="mt-1 text-2xs text-amber">Set DESK_API_URL in Vercel to show your worker&apos;s real URL here.</p>}
            </li>
            <li>Paste the message JSON from the builder. Replace the secret with the worker&apos;s TV_WEBHOOK_SECRET; keep the timeframe matching the chart.</li>
            <li>Repeat for the short condition, then for every symbol and timeframe. Ten timeframes per symbol gives the confluence score full coverage.</li>
          </ol>

          <div className="grid grid-cols-1 content-start gap-3">
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-2xs text-dim">
                timeframe
                <select className="field" value={tf} onChange={(e) => setTf(e.target.value as Timeframe)}>
                  {TIMEFRAMES.map((t) => <option key={t}>{t}</option>)}
                </select>
              </label>
              <div role="group" aria-label="Signal" className="flex gap-1">
                {(["long", "short", "flat"] as const).map((s) => (
                  <button key={s} type="button" aria-pressed={signal === s} onClick={() => setSignal(s)} className={`btn min-h-9 px-3 text-xs ${signal === s ? (s === "long" ? "border-up text-up" : s === "short" ? "border-down text-down" : "border-dim") : "text-dim"}`}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between text-2xs text-dim">alert message<CopyButton text={template} /></div>
              <pre className="code whitespace-pre-wrap break-all">{template}</pre>
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between text-2xs text-dim">test from a terminal<CopyButton text={curl} /></div>
              <pre className="code">{curl}</pre>
            </div>
            <p className="text-2xs leading-relaxed text-dim">
              Symbols are normalized, so BINANCE:BTCUSDT.P, BTCUSDT and BTC-PERP all land on BTC. A wrong secret returns 401 and nothing is recorded.
            </p>
          </div>
        </Panel>
      </div>
    </>
  );
}
