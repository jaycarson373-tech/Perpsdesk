# Venues

What each venue exposes, what it costs, and what is verified. "Verified" means checked against the live API or official docs on the date given. Anything not marked verified is a placeholder to confirm.

| Venue | Adapter | Data API | Trading | Maker / taker | Funding | Min order | Max lev | Notes |
|---|---|---|---|---|---|---|---|---|
| REAL | `venues/real.ts` | indexer (public) | POST matching API + signer (not wired) | **0% / 0.019%** (beta, verified 2026-12-10) | hourly | $10 mainnet, $0 testnet (BTC) | 40x BTC mainnet | see below |
| Hyperliquid | `venues/hyperliquid.ts` | info API | agent keys | 0.015% / 0.045% (base) | hourly | | | |
| Pacifica | `venues/pacifica.ts` | REST | agent keys | 0.015% / 0.04% at tier 1 (verified, tiers below) | hourly | | | MM program |
| Lighter | `venues/lighter.ts` | REST | API keys | 0 / 0 (verified) | `/funding-rates` is 8h: divide by 8 | | | refuses US IPs |
| Extended | `venues/extra.ts` | REST | API keys | 0 / 0.025% (unverified) | hourly | | | refuses US IPs, stock perps have off-hours |
| Paradex | `venues/extra.ts` | REST | API keys | 0 / 0.02% API orders (verified) | 8h (per-market interval) | | | |
| Backpack | `venues/extra.ts` | REST | API keys | 0.02% / 0.05% (unverified) | hourly | | | depth bids come ascending |
| Imperial | `venues/imperial.ts` | | | 1 bp open + 1 bp close, no maker/taker split (docs) | | | | points below |
| Variational | none yet | analytics only | RFQ, house (OLP) is every counterparty | **0 fees** (docs) | | | | settles on Arbitrum; points to Q4 2026 |

## REAL (real.xyz)

- **Indexers:** mainnet `https://indexer.api.real.xyz/api/v1`, testnet `https://indexer.api.testnet.real.xyz/api/v1`. Pick with `REAL_ENV`.
- `GET /markets`: id, symbol (`BTC-USDT`; testnet also lists HL-mirrored `BTC-USDT-HL`, kept apart as `BTC-HL`), `price` (mark, oracle based), funding config, `order_rules` (tick, lot, `min_order_value`, `maker_shield_ms` 200), `risk_engine` (imr, mmr, `max_leverage`), fee rates, `trading_mode.effective_mode`, designated MM accounts under `roles`.
- `GET /funding-rates/historic`: `funding_rate` per hourly settlement = `corrected_premium / 8`, so it is already per hour.
- `GET /markets/{id}/orderbook`: resting **orders**, aggregated by price into levels by the adapter. Mainnet BTC on 2026-12-10: ~0.5 bp spread, ~0.9 BTC per level.
- `GET /trades`, `/liquidations`, `/accounts/{id}`, `/accounts/{id}/orders|fills`, `/positions/*`, `/funding-payments`, `/balance-updates`, `/deposits`: public, paged with `p[s]` (size) and `p[c]` (cursor), filters like `f[account_ids]`, `f[market_ids]`.
- **Who trades (mainnet, 6.4h sample 2026-12-10):** ~$27M/day pace, but 22 accounts; REAL's two designated market-maker accounts were 95.9% of two-sided volume, and fees were paid on 0.5% of trades. Outside flow was roughly $1M/day. Ask REAL how future points/rewards treat volume traded against their MMs before scaling volume there.
- **Testnet:** 1,000 USDT on approval, top-up when under 200 (every 2h). Testnet has fee tiers with maker rebates that mainnet docs don't list; testnet insurance fund is empty (REAL confirmed), so liquidations/ADL behave differently from mainnet.
- **Paper market maker on the mainnet tape** (fsvo-lab `lab/mm_sim.py`, first 6.4h run): quoting 1–3 bps from the last price filled ~$0.5–0.9M/day across all markets but lost ~$350–400 per $1M to adverse selection; ~10 bps was roughly breakeven at ~$100k/day. A full week is being tested.

## Imperial (imperial.trade, Solana)

Verified live 2026-12-10. Base `https://api.imperial.trade/api/v1` (the web app uses `api.imperial.space`, same backend). Market data needs no auth.

- `GET /armada/markets`: about 340 markets (crypto, stocks, commodities, FX). `imperialFundingRate1hPct` is the rate Imperial charges, in **percent per hour**; null on most markets (no rate in force). `fundingRate1hPct` and `dailyQuoteTokenVolume` belong to the reference venue, not Imperial. `openInterest` is in base units.
- `GET /armada/orderbook?asset=BTC&depth=N` (max 200): aggregated levels. Fills are priced off the combined Lighter + Hyperliquid books, so the book is a reference, not a CLOB.
- Funding accrues every second on **entry notional** and settles when the position changes. No settlement time, no public per-market history.
- Fees: 1 bp on open, 1 bp on close. Min order $10 (limits $15). Max leverage net of fees: BTC 232x, SOL ~180x, ETH ~99x.
- Points endpoints are public (undocumented): `/points/me/{wallet}`, `/points/current-week/{wallet}`, `/points/history/{wallet}`, `/points/leaderboard?period=week`.
- Trading needs a wallet-signed JWT (delegate keys supported); withdrawals need the wallet itself. Not wired.

## RISEx (rise.trade, RISE chain)

Verified live 2026-12-10. Base `https://api.rise.trade` (testnet `api.testnet.rise.trade`, `RISEX_ENV=testnet`). Ported from perpbot.

- `GET /v1/markets`: about 67 markets, "BTC/USDC". `current_funding_rate` is a fraction per hour (settles hourly; `funding_rate_8h` = x8). Times are nanoseconds. `open_interest` in base units.
- `GET /v1/orderbook?market_id=1&limit=N`: price levels. `GET /v1/markets/id/{id}/funding-rate-history?limit=N`: hourly history, up to 168 rows (7 days).
- Fees ([docs](https://docs.risechain.com/docs/risex/trading/fees)), 14-day volume tiers: under $5M taker 3 bps / maker 1 bp; $5M 2.5/0.75; $25M 2.1/0.5; $100M 1.7/0.25; $500M+ 1.55/0. No maker rebate program (MM fee-tier trials via Discord ticket).
- Trading: register an API-wallet signer once, then EIP-712 permits per action. Not wired.

## TxFlow (txflow.com, own L1)

Verified live 2026-12-10. `POST https://rpc.txflow.com/info` with header `x-api-version: 2026-08-16` (testnet `rpc.txflow-testnet.xyz`).
- `perpMeta`: ~237 live markets keyed by numeric `index`. HL-style bulk reads (`metaAndAssetCtxs`, `allMids`, `fundingHistory`) are 403, so the adapter keeps one WebSocket on `allAssetCtxs` (ping every 10s).
- Funding is **percent** per 1h (0.00125 = 0.00125%/h; 180+ markets sit at that baseline). OI in base units. No public funding history and no 24h volume on the WS.
- Fees VIP0: maker 1.5 bps, taker 4.5 bps (14-day ladder down to 0 / 2.4). No rebate.
- Points S1: 1.25M/week from volume, OI, activity, fees, TVL, referrals (weights secret). No public per-wallet points read.
- Agent keys are trade-only (cannot withdraw). Geo: not for US, CN, SG, CA, UK.

## Phoenix perps (phoenix.trade, Solana)

Verified live 2026-12-10. `https://perp-api.phoenix.trade`, bare symbols (`SOL`, `kBONK`).
- `/v1/view/exchange/markets` + `/v1/markets/stats/latest` (~116 markets incl. stocks, FX). Funding is **percent** per 1h. OI in base units.
- `/v1/view/orderbook/{sym}` (CLOB + spline AMM), `/v1/funding/{sym}/rates` history (% per 1h). Ignore `/funding/overview` `fundingRate` (units differ per market).
- Fees: taker 3.5 bps, maker 0.5 bps (FX 1/10). No points; Tailwind rebates 10% of funding paid on majors. Exchange is gated (invite/referral).

## Arcus (arcus.xyz, Robinhood Chain)

Verified live 2026-12-10. dYdX team x Robinhood, USDG collateral. `https://api.arcus.xyz` (testnet `api.testnet.arcus.xyz`).
- `/v1/markets`: ~86 markets, "BTC-USD", "KBONK-USD" (x1000). Funding is a **fraction** per 1h (`fundingRate` last, `nextFundingRate` forecast). Max leverage = 1/`initialMarginFraction`. An OFFLINE "PEPE-USD" duplicates the live "KPEPE-USD"; the ONLINE one wins.
- `/v1/l2OrderBook/{market}`, `/v1/fundingRates?market&from&to` (microseconds).
- Fees (30-day): base 1.5/4.5 bps maker/taker; maker rebate only from $500M. Points S1 250k/week (formula not public). Public per-wallet `/v1/leaderboard?address=` (volume, fees, PnL; 1e9 = $1).
- Ed25519 API keys registered by the wallet cannot withdraw. Not for US, CA, UK.

## Pacifica fee tiers (docs, 30-day volume, verified 2026-12-08)

| Tier | Volume | Maker | Taker |
|---|---|---|---|
| 1 | 0 | 0.015% | 0.040% |
| 2 | > $5M | 0.012% | 0.038% |
| 3 | > $10M | 0.009% | 0.036% |
| 4 | > $25M | 0.006% | 0.034% |
| 5 | > $50M | 0.003% | 0.032% |
| VIP 1–3 | > $100M / $250M / $500M | 0.000% | 0.030% / 0.029% / 0.028% |

No negative maker rate. Market maker program (apply via ops@pacifica.fi or Discord): zero fees on maker fills, plus a pool of 12% of fees from MM counterparties + points, scored on maker volume, pairs, spread, depth and uptime. Funding hourly: `(premium + clamp(interest - premium, ±0.05%)) / 8`, capped ±4%/h. Builder codes: builder sets a fee rate up to the user's approved max; 10% of print-order premiums.

## Points rules (what we know)

- **Imperial** (docs): weekly pools of 15,000 trading points + 5,000 referral points. Share = weekly volume × boosts. **Eligible volume is capped at 250× your average open interest** (holding positions matters, churning doesn't). Boosts add up to 7.4x: season trader +0.7x, rank tiers up to +1.0x, daily streak ($100+/day) up to +0.6x, weekly streak ($1k+/week) up to +0.6x, losing-week boost up to +0.5x, Telegram/X link +0.5x for 7 days each, referral code +0.25–0.5x.
- **Pacifica:** points weekly; MM program points (2M per period). Volume is very MM-heavy (34–44x volume/TVL on weekdays).
- **Variational:** Omni points since Dec 2025, weekly on Fridays, ends no later than end of Q4 2026; 10% referral; activity metrics not published; inorganic activity can be excluded.
- **REAL:** no points program announced yet.
