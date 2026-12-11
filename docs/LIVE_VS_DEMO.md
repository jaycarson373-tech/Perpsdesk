# What's live and what's demo

Status as of milestone 1 (2026-12-07), from a local run with `MOCK=false`.

## Three ways the desk can run

| | Market data | Orders | Accounts / balances | FSVZO signals |
|---|---|---|---|---|
| **Dashboard demo** (no `DESK_API_URL`) | Generated in the dashboard | None | Generated grid, in-memory settings | Generated |
| **Worker, `MOCK=true`** (default) | Simulated venues | Paper ledger | `data/accounts.json`, paper equity | Random mock alerts |
| **Worker, `MOCK=false`** | **Live public APIs** | Paper ledger | `data/accounts.json`, paper equity | TradingView webhooks only |

No configuration places real orders yet. `LIVE_TRADING` / `DRY_RUN` are respected, but no venue has a signer (milestones 5 and 6).

## Live with `MOCK=false` (verified 2026-12-07)

| Venue | Markets | Order books | Funding history on boot | Notes |
|---|---|---|---|---|
| Hyperliquid | 235 | yes | yes (7 days) | |
| Pacifica | 81 | yes | yes | |
| Lighter | 254 | yes | yes | `/funding-rates` is 8h, divided by 8 |
| Extended | 415 | yes | no, accrues from first tick | Some listed markets (e.g. `CL-USD`) return no order book: logged and skipped |
| Paradex | 63 | yes | no, accrues from first tick | 8h funding, normalised per hour |
| Backpack | 89 | yes | yes | |
| REAL (mainnet; `REAL_ENV=testnet` for testnet) | 12 (testnet 17) | yes, built from resting orders | yes (hourly settlements) | Added 2026-12-10. Mark is oracle-based (BTC ~4 bps above book mid); no OI / 24h volume in the indexer. See docs/VENUES.md |
| Imperial | ~340 (most without funding) | yes, aggregated reference book | no (continuous accrual, no public history) | Added 2026-12-10. 1 bp per side. OI and 24h volume included. See docs/VENUES.md |
| Imperial, Variational | none | none | none | No adapter yet (milestone 2). Their accounts show "no adapter yet (manual)" |

All of these are public endpoints. **No API keys are needed for live data.**

Live and working from that data:
- Funding-arb ranking: per-hour normalisation, realised 24h / 7d, fee + spread + slippage costs at `legNotionalUsd`.
- Spread-arb scanning across the books the desk fetches (`desk.maxBookSymbols` per venue per tick).
- The paper executor fills against the **real** order books (walks levels, charges the venue's fee), so paper PnL reflects real prices and liquidity.
- Settings, presets, change log, revert, per-account overrides, the mode ladder: all apply to the running worker on the next tick.

## Still simulated or manual, even with `MOCK=false`

- **Orders**: paper only. Market-maker fills are simulated (a quote fills when the next book trades through it).
- **Balances / equity**: `capitalUsd` from `accounts.json` plus paper PnL. Not read from the venues yet (account state comes with the milestone 2 adapters).
- **FSVZO**: with `MOCK=false` the only source is TradingView webhooks. With no alerts, FSVZO accounts stay flat. The in-code indicator arrives with the parity test in milestone 2.
- **Points**: entered on the Points page or via CSV. No venue points APIs are wired.
- **Cost per point** on the Wallets grid: net paper trading cost ÷ points entered this week. The full breakdown (fees, funding, slippage, rebates) and the optimisation score arrive in milestone 3.
- **Min order sizes, tick/lot rounding**: not enforced yet, so spread arb can size a leg below a venue's minimum (seen: a $1 BTC leg). Part of the milestone 2 adapter interface.

## Bugs found and fixed during the live run

- A STRK "funding arb" opened between Backpack (0.0524) and Paradex (0.0493): a 6% price gap, so almost certainly not the same contract. Pairs with a gap above `fundingArb.maxPriceGapPct` (default 2%) are now flagged and never traded. The first live run flagged 10 of the top 30, e.g. RESOLV with an 86% gap.
- Extended `CL-USD` crashed the order-book parser. It now raises a clear "no orderbook" error for that symbol only.
- Markets with a zero mark price are skipped.
- Hedged trades (funding arb, spread arb) are now checked leg by leg before the first leg is sent. Before this, a pair whose second leg would hit a risk cap was opened and unwound every tick, paying fees twice each time.
- A self-trade guard blocks an order when another of Jay's accounts on the same venue holds the opposite side. Exits are never blocked. A resting MM quote on the symbol is cancelled before the order goes out, so our accounts can never trade with each other. Each FSVO account on a venue gets its own coin, and market makers take coins no FSVO account there is using.

## Run it locally with live data (Windows PowerShell)

```powershell
# terminal 1: the worker, live data, paper orders
cd C:\dev\Perpsdesk
npm install
cd apps\worker
$env:MOCK = "false"
npm start                      # API on http://localhost:8787

# terminal 2: the dashboard against that worker
cd C:\dev\Perpsdesk\apps\web
npm install
$env:DESK_API_URL = "http://localhost:8787"
$env:DASHBOARD_PASSWORD = "dev"
npm run dev                    # http://localhost:3000, user "desk", password "dev"
```

State is written to `apps\worker\data\`: accounts, ledger, settings, presets, the change log, fills and audit rows. Delete that folder to start fresh.
