import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { variantLabel } from "../accounts/accounts.js";

/**
 * Paper forward-test scorecard. Two modes:
 *   sample: poll the worker's /api/state every --every seconds and append one line per poll to --out (JSONL).
 *   report: read that JSONL and rank strategy x venue by cost per $1M volume and cost per $1k OI-day.
 * Cost = -(PnL incl. fees and funding). Negative cost = it made money while farming.
 * Usage:
 *   tsx src/cli/paperReport.ts sample --url http://localhost:8788 --out data/paper.jsonl --every 60
 *   tsx src/cli/paperReport.ts report --out data/paper.jsonl [--md data/paper_report.md]
 */
const arg = (k: string, d?: string) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : d; };
const mode = process.argv[2];
const out = arg("out", "data/paper.jsonl")!;

interface Acc {
  id: string; venue: string; strategy: string; variant: { timeframe?: string; orderStyle?: "market" | "limit"; leverage?: number; halfSpreadBps?: number; skewBps?: number; biasBps?: number; htf?: string };
  capitalUsd: number; equityUsd: number; feesUsd: number; fundingUsd: number; volumeUsd: number; makerVolumeUsd: number; notionalUsd: number; active: boolean;
}
interface Row { ts: number; accounts: Pick<Acc, "id" | "venue" | "strategy" | "variant" | "capitalUsd" | "equityUsd" | "feesUsd" | "fundingUsd" | "volumeUsd" | "makerVolumeUsd" | "notionalUsd">[] }

async function sample() {
  const url = arg("url", "http://localhost:8788")!;
  const every = Number(arg("every", "60")) * 1000;
  for (;;) {
    try {
      const s = (await (await fetch(`${url}/api/state`)).json()) as { accounts: Acc[] };
      const row: Row = {
        ts: Date.now(),
        accounts: s.accounts.filter((a) => a.active).map(({ id, venue, strategy, variant, capitalUsd, equityUsd, feesUsd, fundingUsd, volumeUsd, makerVolumeUsd, notionalUsd }) =>
          ({ id, venue, strategy, variant, capitalUsd, equityUsd, feesUsd, fundingUsd, volumeUsd, makerVolumeUsd, notionalUsd })),
      };
      appendFileSync(out, JSON.stringify(row) + "\n");
    } catch (e) {
      console.error(new Date().toISOString(), "sample failed:", (e as Error).message);
    }
    await new Promise((r) => setTimeout(r, every));
  }
}

function report() {
  if (!existsSync(out)) throw new Error(`${out} not found`);
  const rows = readFileSync(out, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Row);
  if (rows.length < 2) throw new Error("need at least 2 samples");
  const first = rows[0], last = rows[rows.length - 1];
  const hours = (last.ts - first.ts) / 3.6e6;
  // OI-hours per account: trapezoid over samples
  const oiH = new Map<string, number>();
  for (let i = 1; i < rows.length; i++) {
    const dt = (rows[i].ts - rows[i - 1].ts) / 3.6e6;
    const prev = new Map(rows[i - 1].accounts.map((a) => [a.id, a.notionalUsd]));
    for (const a of rows[i].accounts) oiH.set(a.id, (oiH.get(a.id) ?? 0) + dt * ((a.notionalUsd + (prev.get(a.id) ?? a.notionalUsd)) / 2));
  }
  const f0 = new Map(first.accounts.map((a) => [a.id, a]));
  type G = { n: number; cap: number; pnl: number; fees: number; funding: number; vol: number; maker: number; oiH: number };
  const strat = (a: Row["accounts"][number]) => variantLabel(a);
  // Roll-ups by one knob at a time, so "is limit better than market?" has an answer even with few accounts per setup.
  const knobs = (a: Row["accounts"][number]): string[] => {
    const v = a.variant;
    if (a.strategy === "fsvo") return [`fsvo tf ${v.timeframe ?? "confluence"}`, `fsvo ${v.orderStyle ?? "market"} orders`, `fsvo ${v.htf ? `+${v.htf} filter` : "no filter"}`];
    if (a.strategy === "market_making") return [`mm spread ${v.halfSpreadBps ?? "default"}bp`, `mm skew ${v.skewBps ?? "default"}`, `mm bias ${v.biasBps ?? "default"}`];
    return [a.strategy];
  };
  const by = { knob: new Map<string, G>(), strategy: new Map<string, G>(), venue: new Map<string, G>(), detail: new Map<string, G>() };
  const add = (m: Map<string, G>, key: string, d: G) => {
    const g = m.get(key) ?? { n: 0, cap: 0, pnl: 0, fees: 0, funding: 0, vol: 0, maker: 0, oiH: 0 };
    for (const k of Object.keys(d) as (keyof G)[]) g[k] += d[k];
    m.set(key, g);
  };
  for (const a of last.accounts) {
    const b = f0.get(a.id);
    if (!b) continue;
    const d: G = { n: 1, cap: a.capitalUsd, pnl: a.equityUsd - b.equityUsd, fees: a.feesUsd - b.feesUsd, funding: a.fundingUsd - b.fundingUsd,
      vol: a.volumeUsd - b.volumeUsd, maker: a.makerVolumeUsd - b.makerVolumeUsd, oiH: oiH.get(a.id) ?? 0 };
    add(by.strategy, strat(a), d);
    for (const k of knobs(a)) add(by.knob, k, d);
    add(by.venue, a.venue, d);
    add(by.detail, `${strat(a)} @ ${a.venue}`, d);
  }
  const fmt = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : "-");
  const table = (title: string, m: Map<string, G>) => {
    const t = [`## ${title}`, "", "| | accts | PnL $ | APR on capital | fees $ | funding $ | volume $/day | avg OI $ | cost per $1M vol | cost per $1k OI-day | maker % |", "|---|---|---|---|---|---|---|---|---|---|---|"];
    // Best first: highest return on capital.
    for (const [k, g] of [...m.entries()].sort((x, y) => y[1].pnl / y[1].cap - x[1].pnl / x[1].cap)) {
      const cost = -g.pnl;
      const apr = (g.pnl / g.cap) * (8760 / hours);
      t.push(`| ${k} | ${g.n} | ${fmt(g.pnl)} | ${fmt(apr * 100, 0)}% | ${fmt(g.fees)} | ${fmt(g.funding)} | ${fmt((g.vol / hours) * 24, 0)} | ${fmt(g.oiH / hours, 0)} | ${g.vol > 0 ? fmt((cost / g.vol) * 1e6, 0) : "-"} | ${g.oiH > 0 ? fmt((cost / (g.oiH / 24)) * 1e3, 2) : "-"} | ${g.vol > 0 ? fmt((g.maker / g.vol) * 100, 0) : "-"} |`);
    }
    return [...t, ""];
  };
  const lines = [
    `# Paper forward test: ${fmt(hours, 1)} h, ${rows.length} samples, ${last.accounts.length} accounts`,
    "",
    "APR annualizes PnL (after fees + funding) on the group's capital; short windows exaggerate it. Cost = -PnL: negative = made money.",
    "",
    ...table("By knob (one setting at a time)", by.knob),
    ...table("By setup", by.strategy),
    ...table("By venue", by.venue),
    ...table("Strategy @ venue", by.detail),
  ];
  const md = lines.join("\n");
  console.log(md);
  const mdOut = arg("md");
  if (mdOut) writeFileSync(mdOut, md + "\n");
}

if (mode === "sample") void sample();
else if (mode === "report") report();
else console.error("usage: paperReport.ts sample|report [--url] [--out] [--every] [--md]");
