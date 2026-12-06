import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { CONFIG } from "./config.js";
import type { Desk } from "./engine.js";
import { TvAlert } from "./fsvo/signals.js";
import { addPoints, allPoints, fitPointsModel, PointsEntry, toCsv, weekStart } from "./points/points.js";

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
        return send(res, 200, snap.accounts.map((a) => ({ week: weekStart(), accountId: a.id, wallet: a.wallet, venue: a.venue, strategy: a.strategy, volumeUsd: a.volumeUsd, makerVolumeUsd: a.makerVolumeUsd, feesUsd: a.feesUsd, pnlUsd: a.realizedPnlUsd + a.fundingUsd - a.feesUsd, points: null })));
      }
      if (req.method === "GET" && url.pathname === "/api/points") return send(res, 200, allPoints());
      if (req.method === "GET" && url.pathname === "/api/points.csv") return send(res, 200, toCsv(allPoints()), "text/csv");
      if (req.method === "POST" && url.pathname === "/api/points") {
        const rows = (await body(req)) as unknown[];
        const parsed = (Array.isArray(rows) ? rows : [rows]).map((r) => PointsEntry.parse(r));
        parsed.forEach(addPoints);
        return send(res, 200, { added: parsed.length });
      }
      if (req.method === "GET" && url.pathname === "/api/points/model") {
        const rows = allPoints();
        const venues = [...new Set(rows.map((r) => r.venue))];
        return send(res, 200, venues.map((v) => fitPointsModel(rows, v) ?? { venue: v, rows: rows.filter((r) => r.venue === v).length, note: "need 4+ rows" }));
      }

      send(res, 404, { error: "not found" });
    } catch (e) {
      send(res, 500, { error: String(e) });
    }
  });
  srv.listen(CONFIG.port, () => console.log(`[desk] API on :${CONFIG.port}`));
  return srv;
}
