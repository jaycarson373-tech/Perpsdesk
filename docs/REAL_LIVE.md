# REAL live market maker (testnet first)

Real orders on REAL (real.xyz) from your allowlisted account, at small size. **Testnet by default.** Mainnet stays off
until Jay gives an explicit go (it needs `REAL_NETWORK=mainnet` plus the authorization phrase in `REAL_ALLOW_MAINNET`,
checked in both the TS loop and the Rust signer).

## How it works

- `tools/real-exec` is a small Rust program built on REAL's official SDK (github.com/realmarkets/rust-sdk, pinned). It is
  the only thing that holds the key and signs. It only does cancels and post-only GTC limit orders, only in the markets
  the loop passes it, and refuses any order over `REAL_MAX_ORDER_USD` (default $25).
- `npm run real:mm` (apps/worker) runs the quoting loop: every 3s it reads the book, our orders, our position and the
  account PnL from REAL's public indexer, quotes with the "as" model (microprice, vol-scaled spread, inventory lean,
  toxicity pull), and when quotes move it sends ONE transaction: cancel our orders in that market + new bid + new ask.
- Post-only: we never take, so we can never trade against ourselves.
- Every send is written to `<DATA_DIR>/real-live/audit.jsonl` **before** it goes out, then the result after.

## Guards

| guard | default |
|---|---|
| `REAL_MM_LIVE` | `false` = dry run, logs what it would send, sends nothing |
| `REAL_NETWORK` | `testnet` |
| `REAL_MM_MARKETS` | `ETH-USDT` |
| `REAL_MM_BLOCKED` | `BTC-USDT,BTC-USDT-HL` (refuses to start on these) |
| `REAL_MM_ORDER_USD` | $11 per side |
| `REAL_MM_MAX_POS_USD` | $40; past it only the reducing side quotes, reduce-only |
| `REAL_MM_DAILY_LOSS_USD` | $10; past it: cancel all, stop |
| no PnL reading | pull all orders, don't quote that tick |
| kill | Ctrl+C, or create `<DATA_DIR>/REAL_KILL`: cancel all, stop |
| boot | cancels anything left from a previous run |

Quoting knobs: `REAL_MM_HALF_SPREAD_BPS` (floor, 3), `REAL_MM_GAMMA` (1), `REAL_MM_VOL_MULT` (3), `REAL_MM_TOXICITY`
(true), `REAL_MM_TICK_MS` (3000, min 2000).

## Run it on the PC (Windows)

One time:

1. Install Rust: https://rustup.rs (it also asks for the Visual Studio C++ Build Tools; say yes).
2. Build the signer:
   ```
   cd $HOME\trading\perpsdesk\tools\real-exec
   cargo build --release
   ```
3. Put the REAL key in the encrypted keystore (asks for it with no echo; never paste it in chat):
   ```
   cd ..\..\apps\worker
   npm run keys:add -- real1
   ```

Each run (in `apps\worker`):

```
$env:REAL_ACCOUNT_ID = "0x...your trading account id (64 hex)..."
npm run real:mm -- --key real1          # dry run first: check the quotes look sane
$env:REAL_MM_LIVE = "true"
npm run real:mm -- --key real1          # real testnet orders
```

Find the trading account id in the REAL app (account / API section), or it's the `account` you trade from.
