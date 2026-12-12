import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";

/**
 * Bridge to tools/real-exec (Rust, REAL's official SDK): the only process that holds the REAL key and signs.
 * The key reaches it through the inherited env (REAL_PRIVATE_KEY or REAL_KEYSTORE + REAL_KEY_ALIAS); this side never
 * reads, logs or forwards it. One request in flight at a time.
 */
export type RealCmd =
  | { t: "cancel"; market: string; orderId?: string; clientOrderId?: string }
  | { t: "place"; market: string; side: "buy" | "sell"; price: string; qty: string; postOnly: boolean; reduceOnly: boolean; clientOrderId: string };

export interface RealReply { id: string | null; ok: boolean; error?: string; [k: string]: unknown }

export class RealExec {
  private child?: ChildProcessWithoutNullStreams;
  private waiting = new Map<string, (r: RealReply) => void>();
  private seq = 0;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private bin: string, private env: NodeJS.ProcessEnv = process.env, private timeoutMs = 15_000) {}

  /** Starts the signer and waits for its boot line. Rejects with the signer's own message (never the key). */
  start(): Promise<RealReply> {
    return new Promise((resolve, reject) => {
      // Windows sends Ctrl+C to every process in the console, which killed the signer before our cancel-all could go out.
      // Detached (no console) it never sees Ctrl+C; it still exits on its own when our stdin pipe closes.
      const win = process.platform === "win32";
      const child = spawn(this.bin, [], { env: this.env, stdio: ["pipe", "pipe", "pipe"], detached: win, windowsHide: true });
      this.child = child;
      let booted = false;
      child.on("error", (e) => { if (!booted) reject(new Error(`real-exec did not start (${this.bin}): ${e.message}`)); });
      child.on("exit", (code) => {
        for (const [, cb] of this.waiting) cb({ id: null, ok: false, error: `real-exec exited (${code})` });
        this.waiting.clear();
        if (!booted) reject(new Error(`real-exec exited before boot (${code})`));
      });
      child.stderr.on("data", () => {}); // the SDK may log; nothing there is needed and none of it is the key
      createInterface({ input: child.stdout }).on("line", (line) => {
        let r: RealReply;
        try { r = JSON.parse(line) as RealReply; } catch { return; }
        if (r.id === "boot") {
          booted = true;
          return r.ok ? resolve(r) : reject(new Error(`real-exec: ${r.error}`));
        }
        const cb = r.id ? this.waiting.get(r.id) : undefined;
        if (cb && r.id) { this.waiting.delete(r.id); cb(r); }
      });
    });
  }

  call(op: "health" | "batch", extra: { requestId?: string; cmds?: RealCmd[] } = {}): Promise<RealReply> {
    const run = () =>
      new Promise<RealReply>((resolve) => {
        if (!this.child || this.child.exitCode !== null) return resolve({ id: null, ok: false, error: "real-exec not running" });
        const id = `q${++this.seq}`;
        const timer = setTimeout(() => { this.waiting.delete(id); resolve({ id, ok: false, error: "timeout" }); }, this.timeoutMs);
        this.waiting.set(id, (r) => { clearTimeout(timer); resolve(r); });
        this.child.stdin.write(`${JSON.stringify({ id, op, ...extra })}\n`);
      });
    const p = this.chain.then(run, run);
    this.chain = p;
    return p;
  }

  stop() { this.child?.stdin.end(); this.child?.kill(); }
}

/** Orders the engine refused still come back with success=true; pull out each placed/rejected order. */
export function summarizeReport(report: unknown): { success: boolean; rejected: string[]; placed: number; trades: number; errors: string[] } {
  const r = (report ?? {}) as { success?: boolean; receipts?: unknown[]; errors?: Record<string, unknown> };
  const rejected: string[] = [];
  let placed = 0, trades = 0;
  for (const rc of r.receipts ?? []) {
    const sub = (rc as { submit_order_receipt?: { order?: { status?: string; error?: unknown; client_order_id?: string }; trades?: unknown[] } })
      .submit_order_receipt;
    if (!sub) continue;
    trades += sub.trades?.length ?? 0;
    if (sub.order?.status === "Active" || sub.order?.status === "Filled" || sub.order?.status === "PartiallyFilled") placed++;
    else rejected.push(`${sub.order?.client_order_id ?? "?"} ${sub.order?.status}: ${JSON.stringify(sub.order?.error ?? null)}`);
  }
  const errors = Object.entries(r.errors ?? {}).map(([k, v]) => `${k}: ${JSON.stringify(v).slice(0, 200)}`);
  return { success: !!r.success, rejected, placed, trades, errors };
}
