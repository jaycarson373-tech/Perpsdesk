import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import type { Tick } from "./types.js";

/** Loads every tick for the given venues/symbols in [from, to), merged and sorted by receive time. */
export function loadTicks(root: string, venues: string[], symbols: string[], from = 0, to = Infinity): Tick[] {
  const out: Tick[] = [];
  for (const v of venues) {
    for (const s of symbols) {
      const dir = join(root, v, s);
      if (!existsSync(dir)) continue;
      for (const day of readdirSync(dir).sort()) {
        const dayStart = Date.parse(`${day}T00:00:00Z`);
        if (dayStart + 86_400_000 <= from || dayStart >= to) continue;
        for (const f of readdirSync(join(dir, day)).sort()) {
          const lines = gunzipSync(readFileSync(join(dir, day, f))).toString("utf8").split("\n");
          for (const l of lines) {
            if (!l) continue;
            const t = JSON.parse(l) as Tick;
            if (t.t >= from && t.t < to) out.push(t);
          }
        }
      }
    }
  }
  return out.sort((a, b) => a.t - b.t);
}
