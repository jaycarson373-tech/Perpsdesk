import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { CONFIG } from "./config.js";
import type { Desk } from "./engine.js";
import { TvAlert } from "./fsvo/signals.js";
import { addPoints, allPoints, fitPointsModel, PointsEntry, toCsv, weekStart } from "./points/points.js";
import { designExperiment, runLab } from "./points/lab.js";
import { POINTS_RULES, pointsAdvice } from "./points/rules.js";
import { FIELDS } from "./settings/schema.js";
import { LIVE_CONFIRM_PHRASE, SettingsError } from "./settings/store.js";
import { readAll } from "./store/store.js";
import type { Fill } from "./types.js";

const ADMIN_TOKEN = process.env.ADMIN_TOKEN ?? "";

async function body(req: IncomingMessage): Promise<unknown> {
  let raw = "";
  for await (const c of req) { raw += c; if (raw.length > 1e6) throw new Error("body too large"); }
  return raw ? JSON.parse(raw) : {};
}

const send = (res: ServerResponse, code: number, data: unknown, type = "application/json") => {
  res.writeHead(code, { "Content-Type": type, "Access-Control-Allow-Origin": process.env.DASHBOARD_ORIGIN ?? "*", "Access-Control-Allow-Headers": "content-type, authorization" });
  res.end(type === "application/json" ? JSON.stringify(data) : String(data));
};

const safeEq = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const authed = (req: IncomingMessage) => !ADMIN_TOKEN || safeEq(req.headers.authorization ?? "", `Bearer ${ADMIN_TOKEN}`);

export function startServer(desk: Desk) {
  const srv = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://x");
      if (req.method === "OPTIONS") return send(res, 204, "");

      // TradingView webhook (authenticated by the shared secret in the payload).
      if (req.method === "POST" && url.pathname === "/webhook/tradingview") {
        const parsed = TvAlert.safeParse(await body(req));
        if (!parsed.success) return send(res, 400, { error: parsed.error.flatten() });
        if (!safeEq(parsed.data.secret, CONFIG.tradingViewSecret)) return send(res, 401, { error: "bad secret" });
        if (CONFIG.fsvo.source === "code") return send(res, 409, { error: "FSVZO signal source is set to code (built-in); webhooks are ignored. Change it in Settings." });
        const sym = desk.signals.ingest(parsed.data);
        desk.log(`FSVO ${sym} ${parsed.data.timeframe} -> ${parsed.data.signal}`);
        return send(res, 200, { ok: true, symbol: sym });
      }

      if (url.pathname === "/health") return send(res, 200, { ok: true, tick: desk.tickCount });

      if (!authed(req)) return send(res, 401, { error: "unauthorized" });

      if (req.method === "GET" && url.pathname === "/api/state") return send(res, 200, desk.snapshot());

      if (req.method === "POST" && url.pathname === "/api/kill") {
        const { on } = (await body(req)) as { on?: boolean };
        desk.killSwitch = on ?? !desk.killSwitch;
        desk.log(`kill switch ${desk.killSwitch ? "ON" : "off"}`);
        return send(res, 200, { killSwitch: desk.killSwitch });
      }

      // Points: auto-filled draft for this week (volume/fees/pnl from the ledger) — you add the points number.
      if (req.method === "GET" && url.pathname === "/api/points/draft") {
        const snap = desk.snapshot();
        return send(res, 200, snap.accounts.map((a) => ({ week: weekStart(), accountId: a.id, wallet: a.wallet, venue: a.venue, strategy: a.strategy, volumeUsd: a.volumeUsd, makerVolumeUsd: a.makerVolumeUsd, avgOpenInterestUsd: a.notionalUsd, feesUsd: a.feesUsd, pnlUsd: a.realizedPnlUsd + a.fundingUsd - a.feesUsd, points: null })));
      }
      if (req.method === "GET" && url.pathname === "/api/points") return send(res, 200, allPoints());
      if (req.method === "GET" && url.pathname === "/api/points.csv") return send(res, 200, toCsv(allPoints()), "text/csv");
      if (req.method === "POST" && url.pathname === "/api/points") {
        const rows = (await body(req)) as unknown[];
        const parsed = (Array.isArray(rows) ? rows : [rows]).map((r) => PointsEntry.parse(r));
        parsed.forEach(addPoints);
        return send(res, 200, { added: parsed.length });
      }
      if (req.method === "GET" && url.pathname === "/api/points/rules") {
        return send(res, 200, { rules: POINTS_RULES, advice: pointsAdvice(desk.snapshot().accounts) });
      }
      if (req.method === "GET" && url.pathname === "/api/points/lab") {
        const accts = desk.snapshot().accounts;
        const live = POINTS_RULES.filter((r) => r.status === "live").map((r) => r.venue);
        const weekIndex = Math.floor(Date.parse(weekStart()) / (7 * 86_400_000));
        const plans = live.map((v) => ({ venue: v, arms: designExperiment(accts, v, Number(url.searchParams.get("base") ?? 50_000), weekIndex) })).filter((p) => p.arms.length);
        return send(res, 200, { labs: runLab(allPoints()), plans });
      }
      if (req.method === "GET" && url.pathname === "/api/points/model") {
        const rows = allPoints();
        const venues = [...new Set(rows.map((r) => r.venue))];
        return send(res, 200, venues.map((v) => fitPointsModel(rows, v) ?? { venue: v, rows: rows.filter((r) => r.venue === v).length, note: "need 4+ rows" }));
      }

      /* ---------- optimiser ---------- */
      if (req.method === "GET" && url.pathname === "/api/optimizer") return send(res, 200, desk.optimizer.view());
      if (req.method === "POST" && url.pathname === "/api/optimizer") {
        const b = (await body(req)) as { action?: string; id?: string };
        try {
          if (b.action === "plan") return send(res, 200, { proposals: desk.optimizer.runPlanner(), view: desk.optimizer.view() });
          if ((b.action === "apply" || b.action === "reject") && b.id) return send(res, 200, { proposal: desk.optimizer.decide(b.id, b.action), view: desk.optimizer.view() });
        } catch (e) {
          return send(res, 409, { error: e instanceof Error ? e.message : String(e) });
        }
        return send(res, 400, { error: "action must be plan, or apply / reject with an id" });
      }

      /* ---------- settings ---------- */
      if (req.method === "GET" && url.pathname === "/api/settings") {
        return send(res, 200, {
          settings: desk.settings.get(),
          defaults: desk.settings.defaults(),
          fields: FIELDS,
          presets: desk.settings.presets().map(({ name, description, builtIn, createdAt }) => ({ name, description, builtIn, createdAt })),
          confirmPhrase: LIVE_CONFIRM_PHRASE,
          gates: { liveTrading: CONFIG.liveTrading, dryRun: CONFIG.dryRun },
          // Base (pre-override) values so the per-account editor can show what an override changes.
          accounts: desk.accounts.map((a) => ({ id: a.id, wallet: a.wallet, venue: a.venue })),
        });
      }
      if (req.method === "POST" && url.pathname === "/api/settings") {
        const b = (await body(req)) as { patch?: unknown; note?: string; confirm?: string };
        const entry = desk.settings.update(b.patch, { note: b.note, confirm: b.confirm });
        if (entry) desk.log(`settings changed: ${entry.changes.map((c) => c.path).slice(0, 4).join(", ")}${entry.changes.length > 4 ? ` +${entry.changes.length - 4}` : ""}`);
        return send(res, 200, { settings: desk.settings.get(), changed: entry?.changes ?? [], id: entry?.id ?? null });
      }
      if (req.method === "GET" && url.pathname === "/api/settings/log") {
        const limit = Math.min(Number(url.searchParams.get("limit") ?? 100) || 100, 500);
        return send(res, 200, desk.settings.log(limit).map(({ before: _b, after: _a, ...e }) => e));
      }
      if (req.method === "POST" && url.pathname === "/api/settings/revert") {
        const b = (await body(req)) as { id?: string; confirm?: string };
        if (!b.id) return send(res, 400, { error: "id required" });
        const entry = desk.settings.revert(b.id, { confirm: b.confirm });
        if (entry) desk.log(`settings reverted (${entry.changes.length} values)`);
        return send(res, 200, { settings: desk.settings.get(), changed: entry?.changes ?? [] });
      }
      if (req.method === "POST" && url.pathname === "/api/presets") {
        const b = (await body(req)) as { action?: string; name?: string; from?: string; description?: string };
        const name = String(b.name ?? "");
        if (b.action === "save") desk.settings.savePreset(name, b.description);
        else if (b.action === "clone") desk.settings.clonePreset(String(b.from ?? ""), name);
        else if (b.action === "delete") desk.settings.deletePreset(name);
        else if (b.action === "load") { const e = desk.settings.loadPreset(name); desk.log(`preset "${name}" loaded (${e?.changes.length ?? 0} values changed)`); }
        else return send(res, 400, { error: "action must be save | load | clone | delete" });
        return send(res, 200, { presets: desk.settings.presets().map(({ name, description, builtIn, createdAt }) => ({ name, description, builtIn, createdAt })), settings: desk.settings.get() });
      }

      /* ---------- fills (wallet / account pages) ---------- */
      if (req.method === "GET" && url.pathname === "/api/fills") {
        const wallet = url.searchParams.get("wallet"), account = url.searchParams.get("account");
        const limit = Math.min(Number(url.searchParams.get("limit") ?? 200) || 200, 1000);
        const rows = readAll<Fill & { mode: string }>("fills").filter((f) => (!account || f.accountId === account) && (!wallet || f.accountId.startsWith(`${wallet}-`)));
        return send(res, 200, rows.slice(-limit).reverse());
      }

      send(res, 404, { error: "not found" });
    } catch (e) {
      if (e instanceof SettingsError) return send(res, e.status, { error: e.message, issues: e.issues });
      if (e instanceof SyntaxError) return send(res, 400, { error: "Body must be JSON." });
      send(res, 500, { error: String(e) });
    }
  });
  srv.listen(CONFIG.port, () => console.log(`[desk] API on :${CONFIG.port}`));
  return srv;
}
