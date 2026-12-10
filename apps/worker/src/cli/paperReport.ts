import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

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
  id: string; venue: string; strategy: string; variant: { timeframe?: string; orderStyle?: string; leverage?: number };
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
  type G = { n: number; cap: number; pnl: number; fees: number; funding: number; vol: number; maker: number; oiH: number; worst: number };
  const groups = new Map<string, G>();
  for (const a of last.accounts) {
    const b = f0.get(a.id);
    if (!b) continue;
    const key = `${a.strategy}${a.strategy === "fsvo" ? ` ${a.variant.timeframe ?? ""}` : ""} @ ${a.venue}`;
    const g = groups.get(key) ?? { n: 0, cap: 0, pnl: 0, fees: 0, funding: 0, vol: 0, maker: 0, oiH: 0, worst: Infinity };
    const pnl = a.equityUsd - b.equityUsd;
    g.n++; g.cap += a.capitalUsd; g.pnl += pnl; g.fees += a.feesUsd - b.feesUsd; g.funding += a.fundingUsd - b.fundingUsd;
    g.vol += a.volumeUsd - b.volumeUsd; g.maker += a.makerVolumeUsd - b.makerVolumeUsd; g.oiH += oiH.get(a.id) ?? 0;
    g.worst = Math.min(g.worst, pnl);
    groups.set(key, g);
  }
  const fmt = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : "-");
  const lines = [
    `# Paper forward test: ${fmt(hours, 1)} h, ${rows.length} samples, ${last.accounts.length} accounts`,
    "",
    "Cost = -(PnL incl. fees + funding). Negative = made money. Per day figures scale the window linearly.",
    "",
    "| strategy @ venue | accts | PnL $ | fees $ | funding $ | volume $/day | avg OI $ | cost per $1M vol | cost per $1k OI-day | maker % |",
    "|---|---|---|---|---|---|---|---|---|---|",
  ];
  const sorted = [...groups.entries()].sort((x, y) => -x[1].pnl / Math.max(x[1].vol, 1) + y[1].pnl / Math.max(y[1].vol, 1));
  for (const [k, g] of sorted) {
    const cost = -g.pnl;
    lines.push(`| ${k} | ${g.n} | ${fmt(g.pnl)} | ${fmt(g.fees)} | ${fmt(g.funding)} | ${fmt((g.vol / hours) * 24, 0)} | ${fmt(g.oiH / hours, 0)} | ${g.vol > 0 ? fmt((cost / g.vol) * 1e6, 0) : "-"} | ${g.oiH > 0 ? fmt((cost / (g.oiH / 24)) * 1e3, 2) : "-"} | ${g.vol > 0 ? fmt((g.maker / g.vol) * 100, 0) : "-"} |`);
  }
  const md = lines.join("\n");
  console.log(md);
  const mdOut = arg("md");
  if (mdOut) writeFileSync(mdOut, md + "\n");
}

if (mode === "sample") void sample();
else if (mode === "report") report();
else console.error("usage: paperReport.ts sample|report [--url] [--out] [--every] [--md]");
