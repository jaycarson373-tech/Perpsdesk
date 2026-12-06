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
