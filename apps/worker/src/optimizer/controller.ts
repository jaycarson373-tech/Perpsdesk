import { CONFIG } from "../config.js";
import type { SettingsStore } from "../settings/store.js";
import { loadOptimizer, plan, saveOptimizer, scores, type AccountPerf, type OptimizerState, type Proposal } from "./optimizer.js";

interface SnapAccount {
  id: string; venue: string; strategy: string; active: boolean; capitalUsd: number;
  variant: { sizeUsd: number; leverage: number; timeframe?: string; orderStyle: "market" | "limit" };
  realizedPnlUsd: number; unrealizedPnlUsd: number; fundingUsd: number; feesUsd: number; volumeUsd: number; pointsWeek: number | null;
}

export function perfFrom(accounts: SnapAccount[]): AccountPerf[] {
  return accounts.map((a) => ({
    id: a.id, venue: a.venue, strategy: a.strategy, active: a.active, capitalUsd: a.capitalUsd, variant: a.variant,
    netUsd: a.realizedPnlUsd + a.unrealizedPnlUsd + a.fundingUsd - a.feesUsd, volumeUsd: a.volumeUsd, points: a.pointsWeek,
  }));
}

/** Glue between the desk (snapshots, settings) and the pure optimiser. */
export class OptimizerController {
  state: OptimizerState = loadOptimizer();
  constructor(private settings: SettingsStore, private snapshotAccounts: () => SnapAccount[], private log: (m: string) => void = () => {}) {}

  view() {
    const perf = perfFrom(this.snapshotAccounts());
    return { scores: scores(perf, CONFIG.optimizer.pointValueUsd), proposals: [...this.state.proposals].reverse().slice(0, 200), lastPlannedAt: this.state.lastPlannedAt, config: { ...CONFIG.optimizer } };
  }

  /** New proposals replace any still-pending ones. Auto-apply applies them straight away. */
  runPlanner(now = Date.now()): Proposal[] {
    const props = plan(perfFrom(this.snapshotAccounts()), {
      pointValueUsd: CONFIG.optimizer.pointValueUsd,
      maxNotionalPerAccountUsd: CONFIG.risk.maxNotionalPerAccountUsd,
      maxLeverage: CONFIG.risk.maxLeverage,
      day: new Date(now).toISOString().slice(0, 10),
    });
    for (const p of this.state.proposals) if (p.status === "pending") { p.status = "rejected"; p.decidedAt = now; }
    this.state.proposals.push(...props);
    this.state.lastPlannedAt = now;
    saveOptimizer(this.state);
    this.log(`optimiser: ${props.length} proposal(s)`);
    if (CONFIG.optimizer.autoApply === "on") for (const p of props) this.decide(p.id, "apply");
    return props;
  }

  /** Called every tick: runs the planner once every `everyDays`. */
  maybeRun(now = Date.now()) {
    const due = !this.state.lastPlannedAt || now - this.state.lastPlannedAt >= CONFIG.optimizer.everyDays * 86_400_000;
    // Wait for at least 4 accounts with trades; otherwise a first-boot run would push the next one a whole period out.
    const traded = perfFrom(this.snapshotAccounts()).filter((p) => p.active && p.volumeUsd > 0).length;
    if (due && traded >= 4) this.runPlanner(now);
  }

  decide(id: string, decision: "apply" | "reject"): Proposal {
    const p = this.state.proposals.find((x) => x.id === id);
    if (!p) throw new Error("unknown proposal");
    if (p.status !== "pending") throw new Error(`proposal already ${p.status}`);
    if (decision === "apply") {
      const cur = this.settings.get().accounts[p.accountId] ?? {};
      this.settings.update({ accounts: { [p.accountId]: { ...cur, ...p.set } } }, { note: `optimiser: ${p.action} ${p.accountId}` });
      this.log(`optimiser applied ${p.action} to ${p.accountId}`);
    }
    p.status = decision === "apply" ? "applied" : "rejected";
    p.decidedAt = Date.now();
    saveOptimizer(this.state);
    return p;
  }
}
