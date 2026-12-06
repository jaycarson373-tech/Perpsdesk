import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import type { Tick } from "./types.js";

/**
 * Buffers ticks and appends them as gzip members to
 *   <root>/<venue>/<symbol>/<YYYY-MM-DD>/<HH>.jsonl.gz
 * Concatenated gzip members are valid gzip, so a crash loses at most one flush interval.
 */
export class TickWriter {
  private buf = new Map<string, string[]>();
  private timer: NodeJS.Timeout;
  written = 0;

  constructor(private root: string, flushMs = 1000) {
    this.timer = setInterval(() => this.flush(), flushMs);
  }

  static pathFor(root: string, v: string, s: string, t: number) {
    const d = new Date(t).toISOString();
    return join(root, v, s, d.slice(0, 10), `${d.slice(11, 13)}.jsonl.gz`);
  }

  write(tick: Tick) {
    const p = TickWriter.pathFor(this.root, tick.v, tick.s, tick.t);
    (this.buf.get(p) ?? this.buf.set(p, []).get(p)!).push(JSON.stringify(tick));
  }

  flush() {
    for (const [p, lines] of this.buf) {
      if (!lines.length) continue;
      mkdirSync(dirname(p), { recursive: true });
      appendFileSync(p, gzipSync(lines.join("\n") + "\n"));
      this.written += lines.length;
    }
    this.buf.clear();
  }

  close() { clearInterval(this.timer); this.flush(); }
}
