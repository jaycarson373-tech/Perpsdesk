import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { CONFIG } from "../config.js";

/**
 * Local JSONL tables in DATA_DIR, mirrored to Supabase when SUPABASE_URL is set.
 * Tables: audit, fills, funding, points
 */
let sb: SupabaseClient | null = null;
if (CONFIG.supabaseUrl && CONFIG.supabaseServiceKey) sb = createClient(CONFIG.supabaseUrl, CONFIG.supabaseServiceKey);

const path = (table: string) => join(CONFIG.dataDir, `${table}.jsonl`);

export function append<T extends object>(table: string, row: T) {
  mkdirSync(CONFIG.dataDir, { recursive: true });
  appendFileSync(path(table), JSON.stringify(row) + "\n");
  if (sb) void sb.from(table).insert(row).then(({ error }) => error && console.error(`[supabase] ${table}:`, error.message));
}

export function readAll<T>(table: string): T[] {
  if (!existsSync(path(table))) return [];
  return readFileSync(path(table), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as T);
}

export function writeJson(name: string, data: unknown) {
  mkdirSync(CONFIG.dataDir, { recursive: true });
  writeFileSync(join(CONFIG.dataDir, `${name}.json`), JSON.stringify(data, null, 2));
}

export function readJson<T>(name: string, fallback: T): T {
  const p = join(CONFIG.dataDir, `${name}.json`);
  return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as T) : fallback;
}
