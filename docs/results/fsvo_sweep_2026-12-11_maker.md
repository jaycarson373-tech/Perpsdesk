# FSVO sweep (2026-12-11)

2016 setups x 6 coins (BTC, ETH, SOL, HYPE, XRP, DOGE), Hyperliquid candles (up to 5000 bars per timeframe). Cost 1.5 bps per side. Unlevered return per 30 days, averaged across coins. Train = first 60% of each series, test = last 40%.

**88 of 2016 setups made money in both halves.**

## Top 30 (positive in train AND test, ranked by test)

| setup | test /30d | train /30d | test max DD | trades (test) | coins up (test) |
|---|---|---|---|---|---|
| 5m dot L21/H6 +4h confirm2 long-only | 15.19% | 2.17% | 4.40% | 29 | 5/6 |
| 4h line L14/H4 | 9.79% | 0.93% | 34.76% | 467 | 6/6 |
| 4h line L21/H4 | 9.72% | 1.52% | 34.12% | 461 | 6/6 |
| 4h line L10/H4 | 9.10% | 0.22% | 39.91% | 480 | 6/6 |
| 2h line L21/H4 +4h stop2% confirm2 | 6.52% | 0.96% | 22.19% | 244 | 6/6 |
| 30m dot L21/H4 +1h stop1% confirm2 | 6.34% | 0.95% | 7.38% | 88 | 6/6 |
| 2h line L10/H4 +4h stop2% confirm2 | 6.21% | 0.48% | 17.90% | 257 | 6/6 |
| 30m dot L21/H4 +1h stop1% confirm2 long-only | 5.85% | 1.09% | 6.15% | 55 | 5/6 |
| 2h line L21/H4 +4h stop2% | 5.80% | 0.96% | 19.60% | 350 | 6/6 |
| 2h line L14/H4 +4h stop2% confirm2 | 5.76% | 0.49% | 20.55% | 253 | 5/6 |
| 2h line L14/H4 +4h stop2% | 5.59% | 0.82% | 21.13% | 354 | 6/6 |
| 2h line L14/H4 +4h | 5.35% | 2.37% | 25.92% | 354 | 6/6 |
| 2h line L21/H4 +4h | 5.34% | 2.55% | 26.05% | 350 | 6/6 |
| 2h line L10/H4 +4h stop2% | 5.33% | 0.27% | 23.39% | 361 | 6/6 |
| 30m dot L10/H6 +4h confirm2 | 5.29% | 0.76% | 8.96% | 53 | 4/6 |
| 2h line L10/H4 +4h | 4.79% | 1.65% | 28.12% | 361 | 5/6 |
| 30m dot L21/H4 +1h stop2% confirm2 | 4.64% | 1.60% | 9.77% | 87 | 5/6 |
| 30m dot L14/H4 +1h stop1% confirm2 | 4.56% | 1.04% | 6.33% | 86 | 6/6 |
| 30m dot L21/H4 +1h confirm2 | 4.53% | 2.33% | 10.97% | 86 | 6/6 |
| 30m dot L21/H4 +1h stop2% confirm2 long-only | 4.51% | 2.32% | 7.97% | 54 | 5/6 |
| 30m dot L21/H4 +1h confirm2 long-only | 4.38% | 2.78% | 9.44% | 53 | 4/6 |
| 30m dot L10/H6 +4h confirm2 long-only | 4.35% | 1.15% | 9.73% | 36 | 4/6 |
| 4h line L21/H6 confirm2 | 4.16% | 4.77% | 68.44% | 342 | 6/6 |
| 30m dot L14/H4 +1h stop1% confirm2 long-only | 4.11% | 1.14% | 5.98% | 55 | 4/6 |
| 30m dot L14/H6 +4h confirm2 | 3.89% | 1.60% | 9.38% | 52 | 3/6 |
| 2h dot L21/H4 +4h confirm2 long-only | 3.80% | 0.46% | 9.07% | 60 | 5/6 |
| 2h dot L14/H4 +4h confirm2 long-only | 3.75% | 0.32% | 10.47% | 56 | 5/6 |
| 2h dot L10/H4 +4h confirm2 long-only | 3.65% | 0.33% | 11.57% | 54 | 5/6 |
| 2h dot L10/H6 +4h confirm2 | 3.48% | 0.18% | 15.66% | 84 | 6/6 |
| 4h line L21/H6 stop2% confirm2 | 3.48% | 0.50% | 47.54% | 372 | 6/6 |

## By timeframe (avg test /30d over all setups)

| value | avg test | share positive |
|---|---|---|
| 4h | 0.18% | 42% |
| 2h | -0.61% | 39% |
| 15m | -1.40% | 45% |
| 5m | -3.97% | 40% |
| 1h | -4.04% | 20% |
| 30m | -7.06% | 26% |

## By colour (avg test /30d over all setups)

| value | avg test | share positive |
|---|---|---|
| dot | -1.78% | 45% |
| line | -4.85% | 26% |

## By FSVZO length/harmonics (avg test /30d over all setups)

| value | avg test | share positive |
|---|---|---|
| L21/H4 | -1.09% | 40% |
| L14/H4 | -1.82% | 39% |
| L10/H4 | -2.64% | 37% |
| L14/H6 | -4.48% | 32% |
| L21/H6 | -4.64% | 32% |
| L10/H6 | -5.22% | 32% |

## By higher-timeframe filter (avg test /30d over all setups)

| value | avg test | share positive |
|---|---|---|
| 4h | 1.98% | 53% |
| none | -5.43% | 26% |
| 1h | -7.89% | 25% |

## By trailing stop (avg test /30d over all setups)

| value | avg test | share positive |
|---|---|---|
| 2% | -2.27% | 35% |
| 1% | -3.66% | 30% |
| none | -4.01% | 41% |

## By confirm bars (avg test /30d over all setups)

| value | avg test | share positive |
|---|---|---|
| 2 | -0.92% | 44% |
| 1 | -5.71% | 27% |

## By direction (avg test /30d over all setups)

| value | avg test | share positive |
|---|---|---|
| long+short | -2.40% | 40% |
| long-only | -4.23% | 31% |

## Current paper-grid setups

| setup | test /30d | train /30d |
|---|---|---|
| 5m dot L14/H4 | -50.19% | -82.73% |
| 5m dot L14/H4 stop2% | -32.38% | -91.42% |
| 5m dot L14/H4 +1h | -40.40% | -35.04% |
| 5m dot L14/H4 +1h stop2% | -36.48% | -42.04% |
| 5m dot L14/H4 +4h | -3.06% | -28.63% |
| 5m dot L14/H4 +4h stop2% | -0.28% | -31.62% |
| 15m dot L14/H4 | 3.37% | -19.52% |
| 15m dot L14/H4 stop2% | -1.97% | -20.75% |
| 15m dot L14/H4 +1h | -15.63% | -6.25% |
| 15m dot L14/H4 +1h stop2% | -12.96% | -9.05% |
| 15m dot L14/H4 +4h | 11.52% | -8.24% |
| 15m dot L14/H4 +4h stop2% | 5.44% | -11.65% |
| 30m dot L14/H4 | -7.45% | -5.38% |
| 30m dot L14/H4 stop2% | -5.45% | -8.24% |
| 30m dot L14/H4 +1h | -1.76% | -1.87% |
| 30m dot L14/H4 +1h stop2% | -0.96% | -2.23% |
| 30m dot L14/H4 +4h | 2.72% | -1.80% |
| 30m dot L14/H4 +4h stop2% | 1.02% | -3.27% |
| 1h dot L14/H4 | -8.75% | -11.30% |
| 1h dot L14/H4 stop2% | -8.87% | -11.12% |
| 1h dot L14/H4 +4h | -0.73% | -3.04% |
| 1h dot L14/H4 +4h stop2% | -3.36% | -4.39% |
| 2h dot L14/H4 | -2.19% | -5.43% |
| 2h dot L14/H4 stop2% | -2.13% | -4.95% |
| 2h dot L14/H4 +4h | 0.07% | -1.65% |
| 2h dot L14/H4 +4h stop2% | -1.54% | -1.68% |
| 4h dot L14/H4 | -0.21% | -5.75% |
| 4h dot L14/H4 stop2% | -1.31% | -5.81% |