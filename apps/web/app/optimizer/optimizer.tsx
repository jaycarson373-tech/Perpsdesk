"use client";

import { useState } from "react";
import { ErrorBanner, LoadState, Money, PageTitle, Panel } from "@/components/ui";
import { postDesk, usePoll } from "@/lib/client";
import { int, num, usdCompact } from "@/lib/format";
import type { OptimizerOverride, OptimizerProposal, OptimizerView } from "@/lib/types";

const fmtSet = (o: OptimizerOverride) =>
  [o.sizeUsd !== undefined && `size $${num(o.sizeUsd, 0)}`, o.leverage !== undefined && `${num(o.leverage, 1)}x`, o.timeframe, o.orderStyle]
    .filter(Boolean).join(" · ") || "–";

function scoreTone(s: number) {
  if (s >= 65) return "text-up";
  if (s <= 35) return "text-down";
  return "text-dim";
}

function ProposalRow({ p, busy, onDecide }: { p: OptimizerProposal; busy: boolean; onDecide: (id: string, a: "apply" | "reject") => void }) {
  return (
    <tr>
      <td className="num text-2xs text-dim">{new Date(p.ts).toISOString().slice(0, 16).replace("T", " ")}</td>
      <td className="num">{p.accountId}</td>
      <td><span className={`chip ${p.action === "scale_up" ? "text-up" : "text-amber"}`}>{p.action === "scale_up" ? "scale up" : "re-seed"}</span></td>
      <td className="text-2xs text-dim">{p.reason}</td>
      <td className="num text-2xs"><span className="text-dim">{fmtSet(p.before)}</span> → {fmtSet(p.set)}</td>
      <td className="r">
        {p.status === "pending" ? (
          <span className="flex justify-end gap-1.5">
            <button type="button" className="btn min-h-7 px-2.5 text-xs" disabled={busy} onClick={() => onDecide(p.id, "apply")}>Approve</button>
            <button type="button" className="btn min-h-7 px-2.5 text-xs" disabled={busy} onClick={() => onDecide(p.id, "reject")}>Reject</button>
          </span>
        ) : (
          <span className={`chip ${p.status === "applied" ? "text-up" : "text-dim"}`}>{p.status}</span>
        )}
      </td>
    </tr>
  );
}

export function Optimizer() {
  const view = usePoll<OptimizerView>("optimizer", 15_000);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const act = async (body: { action: "plan" | "apply" | "reject"; id?: string }) => {
    setBusy(true);
    setErr(undefined);
    try {
      await postDesk("optimizer", body);
      await view.refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const d = view.data;
  const pending = d?.proposals.filter((p) => p.status === "pending") ?? [];
  const decided = d?.proposals.filter((p) => p.status !== "pending") ?? [];

  return (
    <>
      <PageTitle title="Optimiser">
        <button type="button" className="btn min-h-8 px-3 text-xs" disabled={busy || !d} onClick={() => act({ action: "plan" })}>Run planner now</button>
      </PageTitle>
      <ErrorBanner error={err ?? (d ? view.error : undefined)} />
      {d && (
        <p className="mb-3 text-2xs text-dim">
          Score = net PnL{d.config.pointValueUsd ? ` + points x $${d.config.pointValueUsd}` : " (set a point value in Settings to count points)"}.
          {" "}Runs every {d.config.everyDays} days; auto-apply is <span className={d.config.autoApply === "on" ? "text-amber" : ""}>{d.config.autoApply}</span>.
          {d.lastPlannedAt ? ` Last run ${new Date(d.lastPlannedAt).toISOString().slice(0, 16).replace("T", " ")} UTC.` : " Not run yet (needs 4+ accounts with trades)."}
        </p>
      )}

      <div className="grid grid-cols-1 gap-4">
        <Panel title="Waiting for you" aside={`${pending.length} proposal${pending.length === 1 ? "" : "s"}`}>
          {pending.length ? (
            <div className="scroll-x">
              <table className="grid-table">
                <thead><tr><th>when</th><th>account</th><th>action</th><th>why</th><th>change</th><th className="r" /></tr></thead>
                <tbody>{pending.map((p) => <ProposalRow key={p.id} p={p} busy={busy} onDecide={(id, a) => act({ action: a, id })} />)}</tbody>
              </table>
            </div>
          ) : (
            <LoadState loading={view.loading} error={view.error} empty emptyText={d?.note ?? "No proposals waiting. Run the planner, or wait for the weekly run."} />
          )}
        </Panel>

        <Panel title="Scores" aside="best first">
          {d?.scores.length ? (
            <div className="scroll-x">
              <table className="grid-table">
                <thead><tr><th>account</th><th>venue</th><th>strategy</th><th className="r">score /100</th><th className="r">net PnL</th><th className="r">points</th><th className="r">cost / point</th><th className="r">volume</th></tr></thead>
                <tbody>
                  {d.scores.map((s) => (
                    <tr key={s.accountId}>
                      <td className="num">{s.accountId}</td>
                      <td>{s.venue}</td>
                      <td className="text-dim">{s.strategy}</td>
                      <td className={`r num ${scoreTone(s.optScore)}`}>{s.optScore}</td>
                      <td className="r"><Money v={s.netUsd} /></td>
                      <td className="r num">{s.points == null ? "–" : int(s.points)}</td>
                      <td className={`r num ${s.costPerPoint != null && s.costPerPoint <= 0 ? "text-up" : ""}`}>{s.costPerPoint == null ? "–" : `$${num(s.costPerPoint, 3)}`}</td>
                      <td className="r num text-dim">{usdCompact(s.volumeUsd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <LoadState loading={view.loading} error={view.error} empty emptyText="No account has traded yet." />
          )}
        </Panel>

        {decided.length > 0 && (
          <Panel title="History" aside="applied and rejected">
            <div className="scroll-x">
              <table className="grid-table">
                <thead><tr><th>when</th><th>account</th><th>action</th><th>why</th><th>change</th><th className="r">status</th></tr></thead>
                <tbody>{decided.map((p) => <ProposalRow key={p.id} p={p} busy={busy} onDecide={() => {}} />)}</tbody>
              </table>
            </div>
          </Panel>
        )}
      </div>
    </>
  );
}
