# Perpsdesk: build plan (the "best version")

Jay's one desk for every perp DEX account he runs: funding arb, spread arb, market making, FSVZO signals, points farming at the lowest (ideally negative) cost per point, and volume pushes when he chooses, all visible and adjustable from the dashboard. Build on what's in this repo; don't start over. Commit and push to `main` after each milestone, with tests passing.

## Principles

1. **Everything adjustable from the dashboard.** Every strategy parameter, size, cap, venue switch, schedule and account assignment lives in a typed config (zod) stored by the worker, edited on a Settings page, with presets (save / load / clone), per-account overrides, a change log and one-click revert. No code edits needed to retune.
2. **Mode ladder per account:** `off` → `paper` → `testnet` (where the venue has one) → `live`. Live needs all of: `LIVE_TRADING=true`, `DRY_RUN=false`, the venue enabled for live in Settings, the account set to `live`, and Jay typing a confirmation in the UI. Paper/testnet results stay visible next to live ones.
3. **Keys.** Trade-only agent/API keys wherever the venue offers them (never withdraw-capable). Entered once on Jay's machine or in Railway variables, stored in the encrypted keystore (`accounts/keystore.ts`), never shown again, never logged, never committed, never asked for in chat.
4. **Terms.** Up to 10 wallets per person per venue (Jay confirmed), so `MAX_ACCTS_<VENUE>` defaults can go to 10. Never self-trade and never self-refer: every order is checked against open orders of all of Jay's accounts on that venue before it's sent, and no strategy ever places opposite sides for two of Jay's accounts on the same venue.
5. **Idempotency key + audit row before every order. Reconcile with the venue on boot.** One-leg failures unwind the other leg immediately.

## Venues

Jay's priority list, in order: **Imperial, REAL, Pacifica, Variational, TxFlow, Lighter, Hyperliquid**, then Nado, RISEx, PopDEX, Extended, Paradex, Backpack, Perpl. (Proxima and Metric are not perp DEXs: leave them out.)

- Already in this repo: Hyperliquid, Pacifica, Lighter, Extended, Paradex, Backpack.
- Port from `jaycarson373-tech/perpbot` (`perpbot/venues/*`): Imperial, Nado, Perpl, RISEx.
- New adapters: **REAL, both testnet and mainnet** as two environments of one adapter (testnet: indexer `https://indexer.api.testnet.real.xyz/api/v1` for markets/funding/accounts, matching API `https://matching.api.testnet.real.xyz` for orders, both found in the testnet web app bundle; mainnet: find the equivalent indexer/matching hosts in the mainnet web app's bundle or REAL's docs and record them in docs/VENUES.md; each account picks its REAL environment, testnet first), **TxFlow** (`txflow-sdk`, testnet API `https://testnet-api.txflow.net`, EIP-712 agent signing), **Variational** (prices/funding; trading when its API opens), PopDEX (research its API first; data-only until a trading API with agent keys exists).
- Write `docs/VENUES.md`: per venue, data API, trading API, agent/API key type (must not be able to withdraw), testnet URL, fees, funding interval, min order, region limits, multi-account rule.

One adapter interface: markets, prices, books, funding (current + history, normalised to per hour; Lighter `/funding-rates` is 8h, divide by 8), account state, and for trading venues place / cancel / amend through agent keys, with min order sizes, tick/lot rounding and region notes (Lighter, Extended and Perpl refuse US IPs: deploy the worker in a non-US Railway region, and only use venues Jay is allowed to use).

## Strategies (all parameterised, all with presets)

- **Funding arb:** long the cheap-funding venue, short the expensive one, same coin and size. Settings: coins, venues, min net APR after fees/slippage, hold horizon, max pairs, size per pair, exit on edge fade / flip / liquidation distance, rebalance threshold, treat >2% cross-venue price gaps as different contracts.
- **Spread arb:** buy cheap / sell rich across venues when the spread beats fees + `SPREAD_MIN_BPS`; close on convergence or timeout.
- **Market maker:** post-only quotes, spread, levels, size, refresh cadence, inventory limit and skew, maker-rebate capture, quote pull on volatility; **FSVZO (+ Crayon when its source is supplied) multi-timeframe confluence skews quotes toward the trend** and pauses the side against it. Self-trade prevention across all of Jay's accounts.
- **Rebate maker (fee-tier aware):** modelled on REAL testnet's #1 volume account (0xe8f5f343…, Dec 2026): post-only limit quotes at the touch on BTC/ETH/ZEC/XAUT-HL, ~$100k–$400k clips, out again within seconds with post-only reduce-only orders; 98% of its volume is maker, 99.9% filled by REAL's designated market maker; at its tier (maker −0.044%, taker 0.018%) rebates were +$589k vs −$159k price PnL over ~5 hours. The desk reads each account's current fee tier and the venue's tier table, and only runs this when expected rebate per $ > expected adverse price PnL per $ (measured live), otherwise it stays off or runs in Volume-boost mode inside the fee budget. Never quotes against Jay's own accounts.
- **FSVZO directional:** per symbol × timeframe (1m, 3m, 5m, 15m, 30m, 1h, 4h) and confluence sets (e.g. 3m+30m+4h all agree). Entry/exit on dot states (strong_bull, bull, bear, strong_bear, overbought ≥40, oversold ≤-40, neutral via noise gate), stop / take profit / exit on flip. Inputs from TradingView webhooks or the in-code indicator (`src/fsvo`, kept identical to `perpbot/fsvzo.py`).
- **Points mode per venue:** *Profit* (target cost per point < 0) or *Volume boost* (Jay sets a weekly fee budget per venue, e.g. $50; the desk raises volume and open interest with real market-neutral activity across venues or maker quoting, tracks the marginal cost of each extra point, and stops at the budget). Never wash trades between Jay's own accounts.
- **Daily activity keeper:** optional one small real trade per account per day if it hasn't traded (never against Jay's own accounts).

## Risk desk (every order passes through it)

Per order, per account, per venue and global notional caps; leverage cap; max open positions; daily loss limit and max drawdown stop (account, venue, global); liquidation-distance guard; stale data guard; funding-flip guard; one play per coin per account option; kill switch global / venue / account (on every page); circuit breaker on repeated errors.

## Points, cost per point, optimiser

- Weekly points per account and venue (venue API where available, otherwise manual entry or CSV), the existing points-formula model, and the points ledger.
- **Cost per point** = (fees + funding paid + slippage + trading losses − trading gains − funding earned − rebates) ÷ points, broken down by component, per account, venue, strategy and week.
- **Optimisation score 0–100** per account, venue, strategy and overall: cost per point vs target (≤0 best), points per $ capital, drawdown, capital utilisation.
- **Weekly optimiser** (port `perpbot/optimizer.py` and the 50-strategy grid): every Monday and on demand, rank account × venue × strategy, propose changes (resize, re-seed losers from winners ±20%, switch strategy, pause) with a before/after projection. Jay approves or rejects each proposal, or turns on auto-apply within bounds he sets. Goal: cost per point ≤ 0 everywhere.

## Dashboard pages (apps/web)

Keep Overview, Opportunities, Accounts, FSVZO, Points and Backtests, and extend:
- **Overview:** month and week PnL with a **breakdown bar by source** (funding arb, spread arb, MM, FSVZO, points/airdrops realised and unrealised, competitions, bug bounties, rebates; fees and funding paid as negatives), equity curve, "needs you" list, kill switch.
- **Wallets:** W01–W10 × venues grid (replaces the Google Sheet), each cell: mode, balance, open positions, today's PnL, points this week, cost per point, strategy, score. Per-wallet page: PnL by venue and strategy, strategy history with each config's result, fills, funding, points.
- **Strategies:** one page per strategy with live state, its settings form, presets and its PnL split (e.g. MM: spread captured, rebates, inventory PnL, fees).
- **Optimiser:** scores, proposals, approve/apply, history of applied changes and their outcome.
- **Ledger:** every income/expense line tagged by source, CSV export.
- **Alerts:** Telegram / Discord routing for fills, errors, kills, optimiser proposals, big funding spreads.
- **Posts:** daily and weekly X post drafts from real numbers plus the breakdown chart image. Drafts only; Jay posts.
- **Settings:** all config, presets, per-account overrides, venue toggles, keys (write-only), mode ladder, change log.

Phone-friendly. Polls every 5 s as today. Password + server-side proxy as today; no `NEXT_PUBLIC_` secrets.

## Milestones (push after each)

1. Run locally, MOCK=false live data, document what's live vs demo. Wallet grid + Settings page with typed config and presets.
2. Venue adapters in Jay's priority order (Imperial, REAL, Pacifica, Variational, TxFlow, Lighter, Hyperliquid, then the rest; no Proxima or Metric) + docs/VENUES.md; FSVZO parity test against `perpbot/fsvzo.py`; FSVZO backtests per timeframe and confluence.
3. Cost-per-point breakdown, optimisation score, weekly optimiser with approve/apply, strategy grid.
4. Market maker with confluence skew + points modes (Profit / Volume boost with fee budget).
5. Testnet execution (agent keys) on venues that have testnets; bug-hunt logging (sent / expected / actual) on every order.
6. Live execution behind the mode ladder, small caps first, only after Jay's explicit go per venue.
7. Overview breakdown, Ledger, Alerts, Posts.
