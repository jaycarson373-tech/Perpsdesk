# perps-desk (v0 starter)

Personal perp DEX desk: funding arb, spread arb, market making, FSVZO signals (TradingView webhooks),
100-account manager with per-venue caps, weekly points log + points-formula reverse engineering.

- Paper trading only. LIVE_TRADING=false and DRY_RUN=true by default; live signers are not implemented.
- MOCK=true (default) runs on simulated markets. Set MOCK=false for live Hyperliquid / Pacifica / Lighter data.
- Each venue's account cap defaults to 1. Raise MAX_ACCTS_<VENUE> only after confirming that venue's multi-account rules.

```
cd apps/worker && npm install && npm test && npm start   # API on :8787
```
API: GET /api/state, POST /api/kill, POST /webhook/tradingview, GET|POST /api/points, GET /api/points.csv, GET /api/points/model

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
```
Pessimistic by default: 150 ms order latency, taker fees + book walk + 1 bp extra slippage, 2% hedge-leg failure,
maker fills only on trades printing THROUGH the quote (30% of their size), books go stale on gaps.
Key output: **cost per $1M of volume** — what it costs to farm points on each venue.
