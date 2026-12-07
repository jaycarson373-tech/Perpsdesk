# perps-desk

Personal perp DEX desk: funding arb, spread arb, market making, FSVZO signals (TradingView webhooks),
100-account manager with per-venue caps, weekly points log + points-formula reverse engineering.

- Paper trading only. LIVE_TRADING=false and DRY_RUN=true by default; live signers are not implemented.
- MOCK=true (default) runs on simulated markets. Set MOCK=false for live Hyperliquid / Pacifica / Lighter data.
- Each venue's account cap defaults to 1. Raise MAX_ACCTS_<VENUE> only after confirming that venue's multi-account rules.

## Apps

| Path | What | Runs on |
|---|---|---|
| `apps/worker` | The desk: strategy loop, paper executor, account manager, points store, HTTP API on `:8787`, tick recorder, backtester | Railway (long-running Node) |
| `apps/web` | Dashboard: Next.js 15 App Router + Tailwind. Self-contained (own `package.json` + lockfile, no imports from the worker) | Vercel, Root Directory `apps/web` |

`apps/web` is deliberately **not** an npm workspace: `npm install` inside it installs only its own deps, exactly as Vercel does.

```
# worker
cd apps/worker && npm install && npm test && npm start        # API on :8787
# dashboard (separate terminal)
cd apps/web && npm install && npm run dev                      # http://localhost:3000, demo data
DESK_API_URL=http://localhost:8787 DASHBOARD_PASSWORD=dev npm run dev   # against the local worker
```

Worker API: `GET /api/state`, `POST /api/kill`, `POST /webhook/tradingview`, `GET|POST /api/points`, `GET /api/points/draft`,
`GET /api/points.csv`, `GET /api/points/model`, `GET /health`.

## Dashboard (apps/web)

Pages: **Overview** (execution gates, PnL totals, kill switch, desk log, errors), **Opportunities** (funding arb with per-hour
normalization, realized 24h/7d, cost bps, net APR, breakeven, flags; spread arb; open pairs), **Accounts** (all accounts with
wallet/venue/strategy/status filters, blocked reasons, per-venue cap usage), **FSVZO** (symbol x timeframe matrix, confluence,
webhook setup + JSON builder), **Points** (model card per venue, weekly log, add a week's entries, CSV), **Backtests**
(commands + a renderer for `--json` reports). Live pages poll every 5 s and pause while the tab is hidden.

How data flows: the browser only ever calls `/api/desk/*` on the dashboard. That route handler runs on the server, adds
`Authorization: Bearer $DESK_ADMIN_TOKEN` and forwards to an allowlisted worker path. The token never reaches the browser.
Writes (`kill`, `points`) need an `Idempotency-Key` header (the UI sends one), are zod-validated, deduplicated for 10 minutes,
and logged as one JSON audit line each in Vercel's runtime logs.

**Demo mode.** With no `DESK_API_URL`, the proxy serves a generated snapshot with the same shape as the worker's
`/api/state`, `/api/points` and `/api/points/model`, and the header shows a "Demo data" badge. Kill switch and points
entries work in memory (reset on cold start). Nothing trades.

**Access.** Once `DESK_API_URL` is set the proxy refuses to serve until `DASHBOARD_PASSWORD` is set (HTTP Basic auth on every
page and API route), so a public Vercel URL can't reach the kill switch. `ALLOW_PUBLIC_DASHBOARD=true` overrides this; leave it off.

### Import to Vercel

1. vercel.com -> **Add New... -> Project** -> import `jaycarson373-tech/perpsdesk`.
2. **Root Directory**: `apps/web` (click Edit next to it). Framework preset: Next.js (auto-detected). Leave build/install commands default.
3. Add environment variables (all server-side; none use the `NEXT_PUBLIC_` prefix):

| Variable | Required | Value |
|---|---|---|
| `DESK_API_URL` | for live data | Worker base URL, e.g. `https://perpsdesk-worker.up.railway.app` (no trailing slash). Leave empty for demo mode. |
| `DESK_ADMIN_TOKEN` | with `DESK_API_URL` | Same value as the worker's `ADMIN_TOKEN`. |
| `DASHBOARD_PASSWORD` | with `DESK_API_URL` | Password for the browser login prompt. |
| `DASHBOARD_USER` | no | Login username, default `desk`. |
| `ALLOW_PUBLIC_DASHBOARD` | no | Default `false`. Only `true` if the dashboard sits behind other auth (e.g. Vercel Deployment Protection). |

4. Deploy. With no variables at all the site comes up in demo mode, so you can check it before the worker exists.
   Env var changes need a redeploy (Deployments -> ... -> Redeploy).

### Deploy the worker on Railway

`railway.json` at the repo root configures it: `npm run start -w apps/worker`, health check on `/health`, restart on failure, one replica.

1. railway.com -> **New Project -> Deploy from GitHub repo** -> pick this repo. Keep Root Directory empty (repo root:
   the worker installs from the root lockfile via npm workspaces).
2. **Variables**: at minimum `ADMIN_TOKEN` (long random string, e.g. `openssl rand -hex 32`), `TV_WEBHOOK_SECRET`, `DATA_DIR=/data`.
   Copy anything else you need from `apps/worker/.env.example`. Keep `LIVE_TRADING=false` and `DRY_RUN=true`.
3. **Volume**: add one mounted at `/data`. Accounts, ledger, funding history and points live there; without a volume they reset on every deploy.
4. **Networking -> Generate Domain**. Railway injects `PORT`; the worker reads it. Put the domain in Vercel as `DESK_API_URL`.
5. TradingView alerts point at `https://<domain>/webhook/tradingview` (the dashboard's FSVZO page builds the message JSON).
6. Run one replica only: the desk keeps pairs and quotes in memory and writes JSON files to the volume.

Tick recorder: add a second Railway service from the same repo with start command
`npm run record -w apps/worker -- --venues hyperliquid,pacifica,lighter --symbols BTC,ETH,SOL`, its own volume at `/data`,
and `DATA_DIR=/data`. Railway volumes can't be shared between services, so download the recordings to run backtests locally.

### Environment reference

Worker (`apps/worker`, see `.env.example` for all):

| Variable | Default | Meaning |
|---|---|---|
| `MOCK` | `true` | Simulated markets. `false` = live Hyperliquid / Pacifica / Lighter data. |
| `LIVE_TRADING` / `DRY_RUN` | `false` / `true` | Both must flip for live orders. Live signers are not implemented. |
| `ADMIN_TOKEN` | empty | Bearer token for `/api/*`. Empty = open API: always set it when deployed. |
| `TV_WEBHOOK_SECRET` | `change-me` | Shared secret inside each TradingView alert body. |
| `PORT` / `LOOP_MS` / `DATA_DIR` | `8787` / `5000` / `./data` | HTTP port, tick interval, state directory. |
| `MAX_ACCTS_<VENUE>` | `1` | Confirmed per-venue account cap. |
| `MAX_NOTIONAL_PER_ACCOUNT`, `MAX_LEVERAGE`, `DAILY_LOSS_LIMIT`, `WEEKLY_FEE_BUDGET` | `500`, `5`, `100`, `100` | Risk limits. |
| `FARM_VENUES`, `POINTS_MAX_COST_APR`, `POINTS_MAX_COST_BPS`, `POINTS_ROTATE_HOURS` | empty, `0.1`, `3`, `0` | Points mode. |
| `FA_LEG_NOTIONAL_USD`, `FA_MIN_NET_APR`, `FA_HOLD_HOURS`, `SA_MIN_NET_BPS` | `150`, `0.15`, `72`, `3` | Funding / spread arb thresholds. |
| `FSVO_SYMBOLS` | `BTC,ETH,SOL` | Symbols FSVZO accounts trade. |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | empty | Optional mirror. Worker only, never in the dashboard. |

Dashboard (`apps/web`): `DESK_API_URL`, `DESK_ADMIN_TOKEN`, `DASHBOARD_PASSWORD`, `DASHBOARD_USER`, `ALLOW_PUBLIC_DASHBOARD` (table above).
All are parsed with zod at request time in `apps/web/lib/env.ts`.

### Keeping the types in sync

`apps/web/lib/types.ts` and `lib/schemas.ts` are hand-copied from the worker (`engine.ts` snapshot, `strategies/*`,
`points/points.ts`, `backtest/engine.ts`). When the worker's API shape changes, update them and `lib/demo.ts`.

## How funding opportunities are ranked
- **Per-hour normalization.** Venues settle every 1h, 4h or 8h. Every rate is converted to a per-hour rate before comparing.
  A 4h venue at -0.20% and a 1h venue at -0.05% pay the same; comparing raw rates (as some scanners do) shows a fake 0.15% spread.
- **Realized, not snapshot.** Funding is sampled every tick; ranking uses the lower of the current spread and what the pair actually paid over the last 24h. Spikes are flagged.
- **Real execution cost.** Net APR subtracts taker fees plus bid/ask spread and slippage at the target leg size (`FA_LEG_NOTIONAL_USD`), for open and close on both legs. Thin books are skipped.
- **Market hours.** Stock/RWA perps flagged `marketOpen: false` are not traded.

## Points mode
Set `FARM_VENUES=pacifica,lighter`. Hedged funding/spread trades become allowed at a small expected cost when one leg sits on a farmed venue
(`POINTS_MAX_COST_APR`, default 10%/yr; `POINTS_MAX_COST_BPS` for spread arb, default 3 bps). Profit trades always come first.
`POINTS_ROTATE_HOURS` closes and reopens funding pairs to generate volume.

## Tick recorder
```
npm run record -w apps/worker -- --venues hyperliquid,pacifica,lighter --symbols BTC,ETH,SOL
```
Websocket L2 books, BBO (Hyperliquid) and trades -> `data/ticks/<venue>/<symbol>/<date>/<hour>.jsonl.gz`.
Auto-reconnect with backoff, keepalive pings, stale watchdog, and explicit `gap` records so backtests know where data is missing.
Run it 24/7 on a server near the venues. Pacifica's websocket message format must be verified on first run (see `recorder/feeds.ts`).

## Backtester
```
npm run backtest -w apps/worker -- --strategy spread --venues hyperliquid,lighter --symbols BTC --from 2026-12-07 --to 2026-12-08
npm run backtest -w apps/worker -- --strategy mm --venues pacifica --symbols SOL --half-spread 2
npm run backtest -w apps/worker -- --synthetic ...   # generated data, no recordings needed
npm run -s backtest -w apps/worker -- ... --json > report.json   # report as JSON: paste into the dashboard's Backtests page
```
Pessimistic by default: 150 ms order latency, taker fees + book walk + 1 bp extra slippage, 2% hedge-leg failure,
maker fills only on trades printing THROUGH the quote (30% of their size), books go stale on gaps.
Key output: **cost per $1M of volume** — what it costs to farm points on each venue.
