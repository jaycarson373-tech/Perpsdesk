import { NextResponse, type NextRequest } from "next/server";
import { demoAddPoints, demoFills, demoPoints, demoPointsCsv, demoPointsDraft, demoPointsModel, demoSetKill, demoState } from "@/lib/demo";
import { DemoSettingsError, demoPreset, demoRevert, demoSettings, demoSettingsLog, demoUpdateSettings } from "@/lib/demoSettings";
import { serverEnv } from "@/lib/env";
import { FillsQuerySchema, KillSchema, OptimizerActionSchema, PointsBatchSchema, PresetActionSchema, RevertSchema, SettingsPostSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Dashboard path -> worker path. Anything not listed here is refused; the proxy is not an open relay. */
const GET_ROUTES: Record<string, string> = {
  state: "/api/state",
  points: "/api/points",
  "points/model": "/api/points/model",
  "points/draft": "/api/points/draft",
  "points/rules": "/api/points/rules",
  "points/lab": "/api/points/lab",
  optimizer: "/api/optimizer",
  "points.csv": "/api/points.csv",
  settings: "/api/settings",
  "settings/log": "/api/settings/log",
  fills: "/api/fills",
};
const POST_ROUTES: Record<string, string> = {
  kill: "/api/kill",
  points: "/api/points",
  settings: "/api/settings",
  "settings/revert": "/api/settings/revert",
  presets: "/api/presets",
  optimizer: "/api/optimizer",
};
/** Validated body per POST route. */
const POST_SCHEMAS = { kill: KillSchema, settings: SettingsPostSchema, "settings/revert": RevertSchema, presets: PresetActionSchema, optimizer: OptimizerActionSchema } as const;

// Recently seen idempotency keys (per server instance). Stops double-submits from retries and double taps.
const g = globalThis as unknown as { __deskIdem?: Map<string, number> };
const seen = (g.__deskIdem ??= new Map<string, number>());
const IDEM_TTL_MS = 10 * 60_000;

type Ctx = { params: Promise<{ path: string[] }> };

const json = (data: unknown, status: number, source: "demo" | "live") =>
  NextResponse.json(data, { status, headers: { "x-desk-source": source, "cache-control": "no-store" } });

function audit(entry: Record<string, unknown>) {
  // One JSON line per write: shows up in Vercel's runtime logs as the audit trail.
  console.info(JSON.stringify({ audit: "desk-proxy", ts: new Date().toISOString(), ...entry }));
}

function guard(): { error: string; status: number } | null {
  const env = serverEnv();
  if (env.DESK_API_URL && !env.DASHBOARD_PASSWORD && !env.ALLOW_PUBLIC_DASHBOARD) {
    return { error: "Set DASHBOARD_PASSWORD before connecting a live desk. Without it anyone with the URL could use the kill switch.", status: 503 };
  }
  return null;
}

async function upstream(path: string, init: RequestInit = {}) {
  const env = serverEnv();
  const headers = new Headers(init.headers);
  if (env.DESK_ADMIN_TOKEN) headers.set("authorization", `Bearer ${env.DESK_ADMIN_TOKEN}`);
  return fetch(`${env.DESK_API_URL}${path}`, { ...init, headers, cache: "no-store", signal: AbortSignal.timeout(8000) });
}

async function relay(res: Response) {
  const type = res.headers.get("content-type") ?? "application/json";
  const body = await res.text();
  const headers: Record<string, string> = { "content-type": type, "x-desk-source": "live", "cache-control": "no-store" };
  if (type.includes("text/csv")) headers["content-disposition"] = 'attachment; filename="points.csv"';
  return new NextResponse(res.status === 401 ? JSON.stringify({ error: "Worker rejected the token. Check DESK_ADMIN_TOKEN matches the worker's ADMIN_TOKEN." }) : body, {
    status: res.status === 401 ? 502 : res.status,
    headers,
  });
}

function upstreamError(e: unknown) {
  const msg = e instanceof Error && e.name === "TimeoutError" ? "Worker did not answer within 8s." : `Worker unreachable: ${e instanceof Error ? e.message : String(e)}`;
  return json({ error: `${msg} Check DESK_API_URL and that the worker is running.` }, 502, "live");
}

export async function GET(req: NextRequest, ctx: Ctx) {
  const key = (await ctx.params).path.join("/");
  let target = GET_ROUTES[key];
  if (!target) return json({ error: `Unknown desk path: ${key}` }, 404, "demo");

  // Only fills takes a query, and only these validated keys are forwarded.
  let fillsQuery: { wallet?: string; account?: string; limit?: number } = {};
  if (key === "fills") {
    const q = FillsQuerySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
    if (!q.success) return json({ error: "Bad fills query." }, 400, serverEnv().DESK_API_URL ? "live" : "demo");
    fillsQuery = q.data;
    const qs = new URLSearchParams(Object.entries(q.data).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]));
    if (qs.size) target = `${target}?${qs}`;
  }

  if (!serverEnv().DESK_API_URL) {
    if (key === "settings") return json(demoSettings(demoState().accounts.map(({ id, wallet, venue }) => ({ id, wallet, venue }))), 200, "demo");
    if (key === "settings/log") return json(demoSettingsLog(), 200, "demo");
    if (key === "fills") return json(demoFills(fillsQuery), 200, "demo");
    if (key === "state") return json(demoState(), 200, "demo");
    if (key === "points") return json(demoPoints(), 200, "demo");
    if (key === "points/model") return json(demoPointsModel(), 200, "demo");
    if (key === "points/draft") return json(demoPointsDraft(), 200, "demo");
    if (key === "optimizer") return json({ scores: [], proposals: [], lastPlannedAt: null, config: { pointValueUsd: 0, everyDays: 7, autoApply: "off" }, note: "Connect the worker: the optimiser ranks real paper/live results." }, 200, "demo");
    if (key === "points/lab") return json({ labs: [], plans: [], note: "Connect the worker: the lab fits your logged weeks." }, 200, "demo");
    if (key === "points/rules") return json({ rules: [], advice: [], note: "Connect the worker to see each venue's points rules." }, 200, "demo");
    return new NextResponse(demoPointsCsv(), {
      headers: { "content-type": "text/csv", "content-disposition": 'attachment; filename="points-demo.csv"', "x-desk-source": "demo" },
    });
  }

  const blocked = guard();
  if (blocked) return json({ error: blocked.error }, blocked.status, "live");
  try {
    return await relay(await upstream(target));
  } catch (e) {
    return upstreamError(e);
  }
}

export async function POST(req: NextRequest, ctx: Ctx) {
  const key = (await ctx.params).path.join("/");
  const target = POST_ROUTES[key];
  const live = !!serverEnv().DESK_API_URL;
  const source = live ? "live" : "demo";
  if (!target) return json({ error: `Unknown desk path: ${key}` }, 404, source);

  const blocked = live ? guard() : null;
  if (blocked) return json({ error: blocked.error }, blocked.status, source);

  const idem = req.headers.get("idempotency-key");
  if (!idem || idem.length < 8 || idem.length > 128) return json({ error: "Missing Idempotency-Key header." }, 400, source);
  const now = Date.now();
  for (const [k, t] of seen) if (now - t > IDEM_TTL_MS) seen.delete(k);
  if (seen.has(idem)) return json({ error: "Duplicate request ignored (same Idempotency-Key).", duplicate: true }, 409, source);

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return json({ error: "Body must be JSON." }, 400, source);
  }

  let body: unknown;
  if (key === "points") {
    const p = PointsBatchSchema.safeParse(Array.isArray(raw) ? raw : [raw]);
    if (!p.success) return json({ error: "Invalid points rows.", issues: p.error.issues.slice(0, 10) }, 400, source);
    body = p.data;
  } else {
    const p = POST_SCHEMAS[key as keyof typeof POST_SCHEMAS].safeParse(raw);
    if (!p.success) {
      const msg = key === "kill" ? "Body must be {\"on\": true|false}." : `Invalid ${key} request.`;
      return json({ error: msg, issues: p.error.issues.slice(0, 10) }, 400, source);
    }
    body = p.data;
  }

  seen.set(idem, now);
  audit({
    op: key, source, idempotencyKey: idem,
    rows: Array.isArray(body) ? body.length : undefined,
    killOn: key === "kill" ? (body as { on: boolean }).on : undefined,
    // Settings writes: which top-level sections changed, never values (keeps the log short and secret-free).
    sections: key === "settings" ? Object.keys((body as { patch: object }).patch) : undefined,
    preset: key === "presets" ? body : undefined,
  });

  if (!live) {
    try {
      if (key === "kill") return json(demoSetKill((body as { on: boolean }).on), 200, source);
      if (key === "points") return json(demoAddPoints(body as Parameters<typeof demoAddPoints>[0]), 200, source);
      if (key === "settings") {
        const b = body as { patch: Record<string, unknown>; note?: string; confirm?: string };
        return json(demoUpdateSettings(b.patch, b.note, b.confirm), 200, source);
      }
      if (key === "settings/revert") {
        const b = body as { id: string; confirm?: string };
        return json(demoRevert(b.id, b.confirm), 200, source);
      }
      if (key === "optimizer") { seen.delete(idem); return json({ error: "The optimiser needs the worker; demo mode has no results to rank." }, 400, source); }
      const b = body as { action: "save" | "load" | "clone" | "delete"; name: string; from?: string; description?: string };
      return json(demoPreset(b.action, b.name, b.from, b.description), 200, source);
    } catch (e) {
      seen.delete(idem);
      if (e instanceof DemoSettingsError) return json({ error: e.message }, e.status, source);
      throw e;
    }
  }

  try {
    const res = await upstream(target, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": idem },
      body: JSON.stringify(body),
    });
    if (!res.ok) seen.delete(idem); // let a failed write be retried with the same key
    audit({ op: key, source, idempotencyKey: idem, status: res.status });
    return await relay(res);
  } catch (e) {
    seen.delete(idem);
    audit({ op: key, source, idempotencyKey: idem, status: "unreachable" });
    return upstreamError(e);
  }
}
