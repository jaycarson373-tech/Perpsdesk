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
