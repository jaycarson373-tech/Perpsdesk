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
| Aster | `venues/aster.ts` | Binance-style fapi (public) | API key + signer (not wired) | **0% / 0.04%** crypto, 1.25 bps taker RWA (docs, 2026-12-10) | 8h / 4h / 1h per market, fraction per interval | | | OI one market per call (rolled) |
| edgeX | `venues/edgex.ts` | REST v2 (public) | StarkEx L2 signatures (not wired) | **0.04% / 0.045%** (API default + VIP list, 2026-12-10) | 4h, fraction per interval | | | stock perps follow the real session |
| GRVT | `venues/grvt.ts` | market-data REST (public, POST) | API key + EIP-712 (not wired) | **-0.0001% / 0.045%** Level 1 (help center, 2026-12-10) | 8h / 4h / 1h per market, **percent** per interval | | | tickers one market per call (rolled) |
| Lighter RH | `venues/lighter.ts` (`createLighter`) | REST, same API as Lighter | API keys | **0 / 0** (Standard tier, verified 2026-12-10) | `/funding-rates` is 8h: divide by 8 | | | Robinhood Chain, USDG; see below |
| Ondo Perps | `venues/ondo.ts` | REST (public reads) | SIWE JWT / API keys | **0.02% / 0.05%** base tier (verified 2026-12-10) | hourly, fraction | | | RWA-heavy, 18 crypto; see below |
| Nado | `venues/nado.ts` | gateway + archive REST | EIP-712 linked signer | **0.01% / 0.035%** entry tier (verified 2026-12-10) | API reports 24h rate: divide by 24 | $100 notional (min fee basis) | | Ink L2, USDT0; see below |
| Popdex | `venues/popdex.ts` | web app's keyless REST | wallet-signed | 0.032% taker **unverified**, maker unknown | hourly, fraction | $10 | | Bitget-built; see below |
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

## Aster (asterdex.com, Pro perps)

Verified live 2026-12-10. `https://fapi.asterdex.com`, Binance-futures-style, no key. Docs moved to docs.asterdexcorp.com.
- `/fapi/v1/exchangeInfo`: ~650 symbols. Kept: `status` TRADING + PERPETUAL (SETTLING = being delisted, PENDING_TRADING = not live). One market per base: USDT wins over the USDC / USD1 / `U` duplicates (BTCUSDT over BTCUSD1 and BTCU). `1000PEPE` etc. are x1000. About 567 live.
- `/fapi/v1/premiumIndex` (mark, `lastFundingRate` = **fraction per interval**, `nextFundingTime` ms) + `/fapi/v1/fundingInfo` (`fundingIntervalHours` per market: ~370 at 4h, ~320 at 8h, ~75 at 1h; Aster changes it without notice when a market pins its cap). BTC 0.00008162 per 8h matched arbxyz's 0.008164% / 8h.
- `/fapi/v1/ticker/24hr`: `quoteVolume` in USD. Open interest is **only** per symbol (`/fapi/v1/openInterest?symbol=`, base units), so the adapter refreshes 40 per tick, most-traded first (~15 ticks for all). Rate limit 2400 weight/min per IP.
- `/fapi/v1/depth?limit=50`, `/fapi/v1/fundingRate?symbol&startTime&limit` (oldest first; interval read from the gap between settlements).
- Fees ([docs](https://docs.asterdexcorp.com/trading/perpetuals/fees-and-specs/fees)): crypto general maker 0 / taker 0.04% (VIP tiers lower it); "Group B" small caps 0.1% taker; RWA 1.25 bps taker flat; USD1 BTC/ETH/SOL 0.04%. MM program and VIP program separate.

## edgeX (edgex.exchange)

Verified live 2026-12-10. `https://edgex-prod-v2.edgex.exchange/api/v2/public` (the host in the API docs' examples). The old `pro.edgex.exchange/api/v1/...` paths now return the web app.
- `meta/getMetaData`: 199 contracts, `BTCUSDC`, `1000PEPEUSDC`. 64 have `enableDisplay: false` (hidden in the app, mostly retired stocks); skipped, leaving 135. `enableOpenPosition: false` = reduce-only.
- `funding/getLatestFundingRate?contractId=a,b,c` takes a comma list, so one call covers every market: `markPrice`, `fundingRate` (**fraction per 4h**, last finalized), `forecastFundingRate`, `fundingTime`. Baseline is 0.00005 / 4h (interest 0.0003/day / 6). BTC 0.00005 matched arbxyz's 0.005% / 4h.
- OI and volume: the documented `quote/getTicker` is one contract per call; the public CMC feed `cmc/getContracts` has all of them. Its `open_interest_usd` is long + short, so the adapter uses `long_open_interest_usd` (one side, like Hyperliquid).
- Stocks/FX: `quote/getMarketStatus?contractId=` (`status: false` outside the real session). One per call, rolled 12 per tick; a stock with no status yet counts as closed.
- `quote/getDepth` takes `level` 15 or 200 only. `funding/getFundingRatePage` with `filterSettlementFundingRate=true` gives settlements, newest first, 100 per page.
- Fees: every contract's `defaultTakerFeeRate` / `defaultMakerFeeRate` is 0.00045 / 0.0004, and `vip/config/list` no-tier rows are those minus the staking discount (0.000441 = 0.00045 x 0.98). VIP 1 ($10M 30d) 0.043% / 0.038%, down to VIP 6 0.02% / 0.015%. The 0.038% taker quoted by third-party reviews is out of date.

## GRVT (grvt.io)

Verified live 2026-12-10. `https://market-data.grvt.io`, every call a POST with a JSON body. api-docs.grvt.io answers 403 from our host, so units come from help.grvt.io and the live data.
- `full/v1/instruments {kind:["PERPETUAL"], is_active:true}`: 184 USDT perps (78 crypto, 98 equities, 8 commodities). `KPEPE`, `KBONK`, `KSHIB` are x1000; `KSTR`, `KAIA`, `KAITO` are not. `funding_interval_hours` 8 / 4 / 1 per market.
- `full/v1/ticker {instrument}` is one market per call. The adapter fetches all of them on the first tick (~5 s), then the 40 stalest per tick; each snapshot carries its ticker's time. `funding_rate` is **percent per that market's interval** (8h baseline 0.01, 4h baseline 0.005; `funding_rate_8h_curr` is the same number despite the name). `open_interest` in base units, volume = `buy_volume_24h_q + sell_volume_24h_q`. `session` reads REGULAR at all hours; TradFi perps trade 24/7 with EWMA marks off-hours.
- `full/v1/book {instrument, depth:50}`, `full/v1/funding {instrument, start_time (ns string)}` (newest first, percent per interval).
- Fees ([help center](https://help.grvt.io/en/articles/9614699-how-does-grvt-s-fee-model-work)), 30-day volume: Level 1 perps maker -0.0001% / taker 0.045%; Level 3 ($5M) -0.0008% / 0.039%; Level 9 ($1B) -0.003% / 0.024%.

## Lighter RH (robinhoodchain.lighter.xyz, Robinhood Chain)

Verified live 2026-12-10. A separate Lighter exchange (own accounts, books and funding) with the **same REST API** as Lighter mainnet ([docs](https://docs.lighter.xyz/developers/robinhood-chain/overview)), so `createLighter({ id: "lighterrh", base })` reuses the Lighter adapter. Base `https://api.rh.lighter.xyz/api/v1` (`LIGHTER_RH_API`), testnet `api.rh-testnet.lighter.xyz`, chain ID 466324, USDG collateral.
- ~81 live perp markets (stocks, ETFs, pre-IPO, commodities, crypto), ~$390M/day. `/funding-rates` is 8h-normalized like mainnet (/8); `/fundings` history is percent per hour with the paying side. Checked against arbxyz (BTC 0.0001 %/h, NATGAS -0.2021 %/h, identical).
- Markets with `status: "inactive"` (e.g. `SNDK_DELISTED`) or `is_frozen` are skipped (also on Lighter mainnet now).
- Fees: Standard (default) 0 / 0; Plus 0.015% / 0.015%; Premium 0.012% / 0.035% down to 0.0084% / 0.0245% at $500M+ 14d. Standard REST limit is 60 req/min.

## Ondo Perps (ondoperps.xyz)

Verified live 2026-12-10 against the [OpenAPI spec](https://docs.ondoperps.xyz/api-reference/rest-spec.json). Base `https://api.ondoperps.xyz` (`ONDO_API`).
- `GET /v1/perps/contracts`: 107 markets, 89 enabled (65 stocks, 12 ETFs, 6 commodities, 2 indices, 2 FX, 2 pre-IPO, 18 crypto). `fundingRate` is the last settled rate, a **fraction per hour**; `nextFundingRate` is the forecast. `openInterest` in base units (one side). `isClosed` flags off-hours (adapter sets `marketOpen: false`), `disabled` = delisted/not launched (skipped). No mark here. `tags` (Crypto / Stock / ETF / Index / Commodity / FX / Pre-IPO) become `assetClass`, so funding arb treats Ondo's crypto perps as crypto and the rest as RWA sessions.
- `GET /v1/perps/mark_prices` (mark), `/v1/perps/depth?market=BTC-USD.P&depth<=100`, `/v1/perps/funding_rate_history?market&startTime&limit` (newest first, 168h available).
- Funding: hourly, interest 0.03%/day; equity perps use a 0.5 multiplier (baseline 0.0000063/h), crypto 1, pre-IPO 0.005; cap ±1%/h (BTC ±0.9%). Checked against arbxyz (BTC 0.00125 %/h, SP500 0.00063 %/h, identical).
- Fees ([docs](https://docs.ondoperps.xyz/fees)), 14-day volume: base 0.02% / 0.05%; $3M 0.015/0.045; $15M 0.01/0.04; $75M 0.005/0.035; $350M 0/0.03; $1.5B -0.003/0.025; $5B -0.005/0.022. The "0.035% taker" figure is tier 3. `GET /v1/perps/fee_tiers` returns `403 forbidden_country` from our egress, so the US is probably restricted for trading; market data is not.

## Nado (nado.xyz, Ink)

Verified live 2026-12-10. Vertex team, USDT0 collateral. Unified host `https://api.prod.nado.xyz` (`NADO_API`); the gateway rejects requests without `Accept-Encoding: gzip|br|deflate` (Node's fetch sends it). arbxyz still showed Nado as down at the same time, while the API answered normally.
- `GET /gateway/v1/query?type=symbols`: `trading_status` live / reduce_only / post_only / not_tradable, fee rates x1e18. `GET /archive/v2/contracts?edge=false`: 84 perps, 78 tradable. `funding_rate` is the **predicted 24-hour rate**: divide by 24 (docs; baseline 0.0003/day = 0.0000125/h, same as Hyperliquid). `open_interest` counts **both sides**; the adapter uses `long_open_interest`. `kBONK`/`kPEPE` are x1000.
- `GET /gateway/v2/orderbook?ticker_id=BTC-PERP_USDT0&depth=N`; `POST /archive/v1 {funding_rate_history:{product_id,start_time,limit}}` returns realized **hourly** `funding_rate_x18`, oldest first. Latest realized BTC hour (-0.00000342) matched the predicted rate /24 (-0.00000333).
- Fees ([docs](https://docs.nado.xyz/core/fees-and-rebates)), 30-day volume: entry taker 3.5 bps / maker 1 bp ($25M: 3 / 0.5; $5B+: 1.5 / -0.8 rebate). FX perps 0.7 / 0.2 bps. Same numbers in the gateway symbols.

## Popdex (popdex.xyz)

Verified live 2026-12-10. Bitget-built DEX on its own chain, USDT collateral. No public API docs (docs.popdex.xyz does not resolve); the adapter uses the web app's keyless reads at `https://app.popdex.xyz/api` (`POPDEX_API`).
- `GET /v1/config/symbols?category=Futures`: 100 markets (45 crypto, 55 RWA; `assetClass` passed through), `fundingInterval` in hours (all 1), `status`, `delistTime`. Cached 5 min.
- `GET /v1/market/tickers?category=Futures&limit<=100&cursor=N`: `markPrice`, `fundingRate` (**fraction per 1h**), `openInterest` (base, one side), `turnover24h` (USD). Checked against arbxyz (BTC 0.00057 %/h, ETH 0.0011 %/h, OI $83.3M, identical).
- `GET /v1/market/orderbook?category=Futures&symbol=BTCUSDT`: ~100 levels per side. No public funding history found.
- Tickers: `BZ` = Brent (aliased to BRENTOIL), `CL` = WTI, `US500` = S&P 500 (SP500), `TECH100` = Nasdaq-100 (XYZ100), `kPEPE` x1000.
- Fees: **unverified**. Not published; the app only gets them over the authenticated account socket. Config uses 0.032% taker as reported and the same for maker (conservative) until confirmed.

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
