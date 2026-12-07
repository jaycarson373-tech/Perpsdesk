"use client";

import { useEffect, useState } from "react";
import { CopyButton } from "@/components/copy";
import { EquityChart } from "@/components/equity-chart";
import { Money, PageTitle, Panel } from "@/components/ui";
import { int, num, pctPlain, usd, usdCompact } from "@/lib/format";
import sample from "@/lib/sample-backtest.json";
import { BacktestReportSchema } from "@/lib/schemas";
import type { BacktestReport } from "@/lib/types";

const STORE_KEY = "perpsdesk.backtest.v1";

const CMDS = [
  {
    title: "Record ticks on a server near the venues (runs 24/7)",
    cmd: "cd apps/worker\nnpm run record -- --venues hyperliquid,pacifica,lighter --symbols BTC,ETH,SOL",
  },
  {
    title: "Backtest spread arb on the recordings, print JSON",
    cmd: "npm run -s backtest -- --strategy spread --venues hyperliquid,lighter --symbols BTC \\\n  --from 2026-12-07 --to 2026-12-08 --json > report.json",
  },
  {
    title: "Backtest market making",
    cmd: "npm run -s backtest -- --strategy mm --venues pacifica --symbols SOL --half-spread 2 --json > report.json",
  },
  {
    title: "No recordings yet: run on synthetic data",
    cmd: "npm run -s backtest -- --synthetic --strategy spread --venues hyperliquid,lighter --symbols BTC --minutes 240 --json",
  },
];

function parse(text: string): { report?: BacktestReport; error?: string } {
  if (!text.trim()) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { error: `Not valid JSON: ${e instanceof Error ? e.message : String(e)}. Run the backtest with --json and npm's -s flag so only the report is printed.` };
  }
  const p = BacktestReportSchema.safeParse(raw);
  if (!p.success) return { error: `This JSON is not a backtest report. Missing or wrong: ${p.error.issues.slice(0, 4).map((i) => i.path.join(".")).join(", ")}.` };
  return { report: p.data };
}

function Report({ r }: { r: BacktestReport }) {
  const venues = Object.entries(r.volumeByVenue).sort((a, b) => b[1] - a[1]);
  const maxV = Math.max(...venues.map(([, v]) => v), 1);
  const hours = (r.to - r.from) / 3_600_000;
  const cost = r.costPer1mVolumeUsd;
  return (
    <div className="grid grid-cols-1 gap-4">
      <section aria-label="Result" className="panel overflow-hidden">
        <div className="grid grid-cols-2 sm:grid-cols-4">
          <div className="col-span-2 border-b border-line bg-raised px-4 py-3 sm:col-span-1 sm:border-r sm:border-b-0">
            <div className="text-xs text-dim">cost per $1M volume</div>
            <div className={`num mt-0.5 text-2xl ${cost > 0 ? "text-down" : "text-up"}`}>{usd(Math.abs(cost))}</div>
            <div className="text-2xs text-dim">{cost > 0 ? "you pay this to farm $1M" : "it pays you per $1M"}</div>
          </div>
          <div className="border-r border-line px-3.5 py-3"><div className="text-xs text-dim">PnL after fees</div><Money v={r.pnlUsd} className="mt-1 block text-lg" /></div>
          <div className="border-r border-line px-3.5 py-3"><div className="text-xs text-dim">fees</div><div className="num mt-1 text-lg">{usd(r.feesUsd)}</div></div>
          <div className="px-3.5 py-3"><div className="text-xs text-dim">max drawdown</div><div className="num mt-1 text-lg text-down">{usd(r.maxDrawdownUsd)}</div></div>
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-1 border-t border-line px-3.5 py-2 text-xs text-dim">
          <span>{r.strategy}</span>
          {r.args && <span>{r.args.symbols.join(", ")} on {r.args.venues.join(" + ")}{r.args.synthetic ? " (synthetic data)" : ""}</span>}
          <span><span className="num text-text">{num(hours, 1)}h</span> of data, <span className="num text-text">{int(r.ticks)}</span> ticks</span>
          <span className="num">{new Date(r.from).toISOString().slice(0, 16).replace("T", " ")} to {new Date(r.to).toISOString().slice(0, 16).replace("T", " ")} UTC</span>
        </div>
      </section>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <Panel title="Equity, marked to market" aside="sampled each minute">
          <div className="p-2">{r.equity?.length ? <EquityChart points={r.equity} /> : <p className="px-3.5 py-6 text-center text-[0.8125rem] text-dim">This report has no equity curve. Re-run with the current worker to include one.</p>}</div>
        </Panel>

        <div className="grid grid-cols-1 content-start gap-4">
          <Panel title="Volume by venue" aside={usdCompact(r.volumeUsd)}>
            <ul className="grid gap-2.5 p-3.5">
              {venues.map(([v, n]) => (
                <li key={v}>
                  <div className="flex justify-between text-xs"><span>{v}</span><span className="num text-dim">{usdCompact(n)}</span></div>
                  <div className="mt-1 h-2 rounded-[2px] bg-ink"><div className="h-full rounded-[2px] bg-amber/80" style={{ width: `${(n / maxV) * 100}%` }} /></div>
                </li>
              ))}
            </ul>
          </Panel>
          <Panel title="Execution">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 p-3.5 text-xs">
              <dt className="text-dim">orders</dt><dd className="num text-right">{int(r.orders)}</dd>
              <dt className="text-dim">fills</dt><dd className="num text-right">{int(r.fills)}</dd>
              <dt className="text-dim">maker fills</dt><dd className="num text-right">{int(r.makerFills)}{r.fills ? <span className="text-faint"> ({pctPlain(r.makerFills / r.fills)})</span> : null}</dd>
              <dt className="text-dim">failed hedge legs</dt><dd className={`num text-right ${r.failedLegs ? "text-amber" : ""}`}>{int(r.failedLegs)}</dd>
            </dl>
          </Panel>
          <Panel title="Assumptions">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 p-3.5 text-xs">
              <dt className="text-dim">order latency</dt><dd className="num text-right">{r.params.latencyMs} ms</dd>
              <dt className="text-dim">extra slippage</dt><dd className="num text-right">{r.params.extraSlipBps} bps</dd>
              <dt className="text-dim">hedge leg failure</dt><dd className="num text-right">{pctPlain(r.params.legFailProb, 1)}</dd>
              <dt className="text-dim">maker queue share</dt><dd className="num text-right">{pctPlain(r.params.makerQueueShare)}</dd>
              <dt className="text-dim">stale book after</dt><dd className="num text-right">{r.params.staleBookMs} ms</dd>
            </dl>
          </Panel>
        </div>
      </div>
    </div>
  );
}

export function Backtests() {
  const [text, setText] = useState("");
  useEffect(() => {
    const saved = localStorage.getItem(STORE_KEY);
    if (saved) setText(saved);
  }, []);
  const { report, error } = parse(text);
  useEffect(() => {
    if (report) localStorage.setItem(STORE_KEY, text);
  }, [report, text]);

  return (
    <>
      <PageTitle title="Backtests">Pessimistic replay: latency, slippage, failed legs and thin queues</PageTitle>
      <div className="grid grid-cols-1 gap-4">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] [&>*]:min-w-0">
          <Panel title="Run a backtest" bodyClass="grid grid-cols-1 gap-3 p-3.5 [&>*]:min-w-0">
            <ol className="grid min-w-0 list-decimal gap-3 pl-5 marker:font-mono marker:text-dim">
              {CMDS.map((c) => (
                <li key={c.title} className="min-w-0 text-[0.8125rem]">
                  <div className="mb-1 flex items-center justify-between gap-2">{c.title}<CopyButton text={c.cmd.replace(/\\\n\s*/g, "")} /></div>
                  <pre className="code">{c.cmd}</pre>
                </li>
              ))}
            </ol>
            <p className="text-2xs leading-relaxed text-dim">
              Recordings land in DATA_DIR/ticks as hourly gzip files with explicit gap records. Backtests treat gaps as stale books and trade nothing until fresh data arrives.
            </p>
          </Panel>

          <Panel
            title="Paste a report"
            aside={
              <span className="flex gap-2">
                <button type="button" className="underline decoration-line-strong underline-offset-2 hover:text-text" onClick={() => setText(JSON.stringify(sample, null, 2))}>Load sample</button>
                {text && <button type="button" className="underline decoration-line-strong underline-offset-2 hover:text-text" onClick={() => { setText(""); localStorage.removeItem(STORE_KEY); }}>Clear</button>}
              </span>
            }
            bodyClass="grid grid-cols-1 gap-2 p-3.5"
          >
            <label htmlFor="bt-json" className="text-2xs text-dim">Output of the backtest CLI with --json. Stays in this browser only.</label>
            <textarea
              id="bt-json"
              className="field min-h-56 resize-y font-mono text-xs leading-relaxed"
              spellCheck={false}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={'{\n  "strategy": "spread_arb(min 2bps)",\n  "pnlUsd": -2.21,\n  ...\n}'}
            />
            {error && <p role="alert" className="text-xs text-down">{error}</p>}
            {report && <p className="text-xs text-up">Report loaded: {report.strategy}</p>}
          </Panel>
        </div>

        {report && <Report r={report} />}
      </div>
    </>
  );
}
