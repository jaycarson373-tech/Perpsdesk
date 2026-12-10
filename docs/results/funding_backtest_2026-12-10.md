# Funding arb backtest: last 7d, $1500 capital, up to 5 pairs, 3x per leg

Venues replayed: hyperliquid, tradexyz, pacifica, lighter, risex, phoenix, arcus, aster, edgex, grvt, lighterrh, ondo, nado (639 legs, 151 symbols). TxFlow / Imperial have no public funding history and are left out.
Today's marks / OI / books stand in for the past; basis P&L between legs ignored; every pair pays entry AND exit costs.

## Current settings

PnL $3.05 = funding $5.53 - costs $2.48 | **APR 10.6%** | 8 pairs opened, max 5 at once

| pair | opened | held h | funding $ | costs $ | net $ |
|---|---|---|---|---|---|
| BRENTOIL lighter/risex | 12-04T11h | closed | 2.86 | 0.46 | 2.40 |
| SOL lighter/risex | 12-05T17h | 125+ | 1.82 | 0.35 | 1.47 |
| BTC lighterrh/risex | 12-06T07h | closed | 0.50 | 0.28 | 0.22 |
| BRENTOIL lighter/tradexyz | 12-10T02h | 20+ | 0.12 | 0.14 | -0.02 |
| BTC lighterrh/risex | 12-09T11h | 35+ | 0.18 | 0.28 | -0.10 |
| ETH lighterrh/risex | 12-07T09h | closed | 0.13 | 0.32 | -0.19 |
| NATGAS lighter/tradexyz | 12-07T07h | closed | 0.06 | 0.32 | -0.27 |
| NATGAS lighter/tradexyz | 12-10T08h | closed | -0.13 | 0.32 | -0.45 |

## Grid (162 settings), best first

| minNetApr | minLegOiUsd | exitAfterHours | maxBreakevenHours | minHistoryHours | APR | PnL $ | funding $ | costs $ | pairs |
|---|---|---|---|---|---|---|---|---|---|
| 0.1 | 250000 | 6 | 48 | 6 | 18.0% | 5.17 | 11.06 | 5.89 | 10 |
| 0.1 | 1000000 | 6 | 48 | 6 | 16.8% | 4.84 | 7.45 | 2.61 | 7 |
| 0.1 | 250000 | 6 | 48 | 12 | 16.7% | 4.80 | 10.69 | 5.89 | 10 |
| 0.2 | 1000000 | 6 | 48 | 6 | 16.0% | 4.62 | 6.49 | 1.87 | 4 |
| 0.2 | 250000 | 6 | 48 | 6 | 15.6% | 4.50 | 10.95 | 6.46 | 9 |
| 0.1 | 1000000 | 6 | 48 | 12 | 15.5% | 4.46 | 7.07 | 2.61 | 7 |
| 0.2 | 250000 | 2 | 24 | 6 | 15.5% | 4.46 | 5.55 | 1.09 | 3 |
| 0.2 | 1000000 | 2 | 24 | 6 | 15.5% | 4.46 | 5.55 | 1.09 | 3 |
| 0.2 | 1000000 | 2 | 48 | 6 | 15.4% | 4.44 | 6.32 | 1.87 | 4 |
| 0.2 | 100000 | 6 | 48 | 6 | 15.4% | 4.42 | 13.42 | 9.00 | 11 |
| 0.1 | 1000000 | 6 | 24 | 6 | 15.2% | 4.37 | 6.20 | 1.83 | 6 |
| 0.2 | 250000 | 6 | 24 | 6 | 15.1% | 4.34 | 5.43 | 1.09 | 3 |
| 0.2 | 1000000 | 6 | 24 | 6 | 15.1% | 4.34 | 5.43 | 1.09 | 3 |
| 0.1 | 1000000 | 2 | 48 | 6 | 15.0% | 4.33 | 6.94 | 2.61 | 7 |
| 0.2 | 1000000 | 6 | 48 | 12 | 14.7% | 4.24 | 6.11 | 1.87 | 4 |

Worst: minNetApr=0.1, minLegOiUsd=100000, exitAfterHours=0, maxBreakevenHours=48, minHistoryHours=12 -> -51.9%. Median: 8.4%.
