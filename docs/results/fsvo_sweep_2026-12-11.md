# FSVO sweep (2026-12-11)

2016 setups x 6 coins (BTC, ETH, SOL, HYPE, XRP, DOGE), Hyperliquid candles (up to 5000 bars per timeframe). Cost 4.0 bps per side. Unlevered return per 30 days, averaged across coins. Train = first 60% of each series, test = last 40%.

**9 of 2016 setups made money in both halves.**

## Top 30 (positive in train AND test, ranked by test)

| setup | test /30d | train /30d | test max DD | trades (test) | coins up (test) |
|---|---|---|---|---|---|
| 4h line L21/H6 confirm2 | 2.57% | 3.15% | 76.23% | 342 | 5/6 |
| 30m dot L21/H4 +1h stop2% confirm2 long-only | 2.54% | 0.41% | 9.00% | 54 | 3/6 |
| 30m dot L21/H4 +1h confirm2 long-only | 2.45% | 0.90% | 10.31% | 53 | 3/6 |
| 4h line L14/H4 long-only | 1.90% | 2.05% | 41.18% | 234 | 4/6 |
| 4h line L21/H4 long-only | 1.88% | 2.35% | 40.06% | 231 | 3/6 |
| 4h line L14/H6 confirm2 | 1.62% | 1.93% | 77.67% | 361 | 5/6 |
| 4h line L10/H4 long-only | 1.52% | 1.68% | 44.50% | 240 | 3/6 |
| 30m dot L14/H4 +1h confirm2 long-only | 0.18% | 1.00% | 10.76% | 52 | 2/6 |
| 4h line L10/H6 confirm2 | 0.10% | 1.95% | 86.78% | 384 | 2/6 |

## By timeframe (avg test /30d over all setups)

| value | avg test | share positive |
|---|---|---|
| 4h | -1.27% | 23% |
| 2h | -2.89% | 24% |
| 1h | -8.19% | 5% |
| 30m | -14.39% | 10% |
| 15m | -14.88% | 10% |
| 5m | -42.84% | 8% |

## By colour (avg test /30d over all setups)

| value | avg test | share positive |
|---|---|---|
| dot | -11.85% | 17% |
| line | -22.40% | 7% |

## By FSVZO length/harmonics (avg test /30d over all setups)

| value | avg test | share positive |
|---|---|---|
| L21/H4 | -14.00% | 14% |
| L14/H4 | -14.93% | 13% |
| L10/H4 | -16.05% | 12% |
| L21/H6 | -18.83% | 10% |
| L14/H6 | -18.92% | 11% |
| L10/H6 | -20.01% | 10% |

## By higher-timeframe filter (avg test /30d over all setups)

| value | avg test | share positive |
|---|---|---|
| 4h | -6.75% | 24% |
| 1h | -21.96% | 6% |
| none | -23.35% | 5% |

## By trailing stop (avg test /30d over all setups)

| value | avg test | share positive |
|---|---|---|
| 2% | -16.06% | 11% |
| 1% | -17.56% | 6% |
| none | -17.76% | 18% |

## By confirm bars (avg test /30d over all setups)

| value | avg test | share positive |
|---|---|---|
| 2 | -11.63% | 19% |
| 1 | -22.62% | 5% |

## By direction (avg test /30d over all setups)

| value | avg test | share positive |
|---|---|---|
| long-only | -13.62% | 10% |
| long+short | -20.63% | 14% |

## Current paper-grid setups

| setup | test /30d | train /30d |
|---|---|---|
| 5m dot L14/H4 | -141.69% | -179.51% |
| 5m dot L14/H4 stop2% | -123.89% | -188.20% |
| 5m dot L14/H4 +1h | -63.01% | -63.40% |
| 5m dot L14/H4 +1h stop2% | -59.09% | -70.39% |
| 5m dot L14/H4 +4h | -26.90% | -61.07% |
| 5m dot L14/H4 +4h stop2% | -24.12% | -64.06% |
| 15m dot L14/H4 | -25.87% | -49.90% |
| 15m dot L14/H4 stop2% | -31.20% | -51.13% |
| 15m dot L14/H4 +1h | -23.99% | -15.26% |
| 15m dot L14/H4 +1h stop2% | -21.31% | -18.06% |
| 15m dot L14/H4 +4h | 2.76% | -16.44% |
| 15m dot L14/H4 +4h stop2% | -3.33% | -19.85% |
| 30m dot L14/H4 | -21.83% | -20.25% |
| 30m dot L14/H4 stop2% | -19.83% | -23.11% |
| 30m dot L14/H4 +1h | -7.37% | -8.11% |
| 30m dot L14/H4 +1h stop2% | -6.57% | -8.47% |
| 30m dot L14/H4 +4h | -1.43% | -6.06% |
| 30m dot L14/H4 +4h stop2% | -3.13% | -7.53% |
| 1h dot L14/H4 | -16.27% | -19.26% |
| 1h dot L14/H4 stop2% | -16.41% | -19.08% |
| 1h dot L14/H4 +4h | -3.23% | -5.55% |
| 1h dot L14/H4 +4h stop2% | -5.86% | -6.91% |
| 2h dot L14/H4 | -6.11% | -9.51% |
| 2h dot L14/H4 stop2% | -6.06% | -9.03% |
| 2h dot L14/H4 +4h | -1.57% | -3.39% |
| 2h dot L14/H4 +4h stop2% | -3.18% | -3.42% |
| 4h dot L14/H4 | -2.16% | -7.79% |
| 4h dot L14/H4 stop2% | -3.26% | -7.84% |