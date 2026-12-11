# FSVO sweep (2026-12-11)

6480 setups x 6 coins (BTC, ETH, SOL, HYPE, XRP, DOGE), Hyperliquid candles (up to 5000 bars per timeframe). Cost 4.0 bps per side. Unlevered return per 30 days, averaged across coins. Train = first 60% of each series, test = last 40%.

**18 of 6480 setups made money in both halves.**

Test window per timeframe (days): 1m 1.4, 3m 4.1, 5m 6.8, 15m 20.4, 30m 40.8, 1h 81.7, 2h 163.3, 3h 78.4, 4h 320.2. Hyperliquid serves the last 5000 bars only, so 1m/3m tests cover a day or two: treat those as noise until paper confirms.

## Top 40 (positive in train AND test, ranked by test)

| setup | test /30d | train /30d | test max DD | trades (test) | coins up | BTC | ETH | SOL | HYPE | XRP | DOGE |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 3h line L21/H6 +4h confirm2 | 4.26% | 4.16% | 24.74% | 78 | 5/6 | 17.34% | 2.41% | 0.47% | 5.43% | 3.99% | -4.05% |
| 3h line L10/H4 confirm2 | 4.19% | 4.21% | 33.54% | 113 | 3/6 | 13.46% | -6.00% | -0.17% | 4.94% | 14.79% | -1.86% |
| 3h line L14/H6 +4h confirm2 | 3.85% | 4.92% | 25.41% | 81 | 4/6 | 12.84% | 5.21% | 4.58% | -0.81% | 3.85% | -2.55% |
| 3h line L14/H4 confirm2 | 3.61% | 6.05% | 34.93% | 111 | 4/6 | 13.19% | -4.28% | -11.02% | 4.52% | 18.62% | 0.62% |
| 3h line L21/H4 confirm2 | 3.54% | 5.88% | 35.80% | 108 | 3/6 | 11.26% | -0.95% | -9.36% | 7.78% | 21.15% | -8.66% |
| 3h line L14/H6 +4h stop2% confirm2 | 3.45% | 0.64% | 14.82% | 87 | 5/6 | 7.20% | 4.32% | 5.73% | -0.71% | 0.74% | 3.43% |
| 30m dot L21/H4 +1h stop2% confirm2 long-only | 2.61% | 0.21% | 9.00% | 54 | 3/6 | 2.53% | -5.17% | -0.96% | 10.67% | -1.43% | 10.02% |
| 4h line L21/H6 confirm2 | 2.57% | 3.15% | 76.23% | 342 | 5/6 | 2.43% | 1.28% | 4.72% | -0.11% | 3.39% | 3.69% |
| 30m dot L21/H4 +1h confirm2 long-only | 2.52% | 0.70% | 10.31% | 53 | 3/6 | 1.15% | -4.94% | -2.05% | 17.24% | -1.47% | 5.19% |
| 4h line L14/H4 long-only | 1.90% | 2.05% | 41.18% | 234 | 4/6 | 1.34% | 0.09% | -0.45% | 10.12% | -0.38% | 0.68% |
| 4h line L21/H4 long-only | 1.88% | 2.35% | 40.06% | 231 | 3/6 | 1.97% | -0.18% | -1.07% | 10.40% | -1.18% | 1.34% |
| 4h line L14/H6 confirm2 | 1.62% | 1.93% | 77.67% | 361 | 5/6 | -0.43% | 1.83% | 2.04% | 0.27% | 2.61% | 3.41% |
| 4h line L10/H4 long-only | 1.52% | 1.68% | 44.50% | 240 | 3/6 | 1.13% | -0.85% | -0.25% | 9.68% | -1.11% | 0.51% |
| 3h line L10/H6 +4h stop2% confirm2 | 1.12% | 0.03% | 14.57% | 90 | 4/6 | 6.20% | 0.47% | 4.49% | -4.03% | -2.68% | 2.29% |
| 30m dot L14/H6 +2h confirm2 long-only | 1.02% | 0.11% | 9.94% | 37 | 3/6 | -3.04% | 7.06% | -5.94% | 9.04% | -4.05% | 3.07% |
| 30m dot L14/H4 +1h confirm2 long-only | 0.25% | 0.79% | 10.76% | 52 | 2/6 | -1.51% | -5.02% | -6.37% | 13.71% | -4.60% | 5.26% |
| 3h line L10/H6 +4h confirm2 | 0.23% | 3.33% | 31.56% | 86 | 3/6 | 7.51% | -5.11% | 3.15% | -7.59% | -2.96% | 6.40% |
| 4h line L10/H6 confirm2 | 0.10% | 1.95% | 86.78% | 384 | 2/6 | -1.31% | -0.66% | -1.43% | -1.86% | 2.33% | 3.50% |

## Trend timeframe x entry timeframe (best setup that made money in both halves; avg of all setups in brackets)

| entry \ trend | none | 1m | 3m | 5m | 15m | 30m | 1h | 2h | 3h | 4h |
|---|---|---|---|---|---|---|---|---|---|---|
| 1m | none (-559.69%) |  | none (-299.30%) | none (-258.59%) | none (-219.48%) | none (-239.59%) | none (-279.87%) | none (-174.00%) | none (-165.90%) | none (-174.19%) |
| 3m | none (-186.37%) |  |  | none (-102.47%) | none (-80.42%) | none (-84.53%) | none (-91.13%) | none (-59.05%) | none (-72.39%) | none (-56.05%) |
| 5m | none (-79.55%) |  |  |  | none (-39.74%) | none (-40.10%) | none (-41.69%) | none (-25.39%) | none (-31.51%) | none (-18.42%) |
| 15m | none (-26.69%) |  |  |  |  | none (-17.52%) | none (-12.35%) | none (-7.06%) | none (-7.69%) | none (-3.93%) |
| 30m | none (-23.29%) |  |  |  |  |  | 2.61% (-11.45%) | 1.02% (-8.24%) | none (-8.53%) | none (-7.54%) |
| 1h | none (-11.30%) |  |  |  |  |  |  | none (-5.72%) | none (-5.87%) | none (-4.93%) |
| 2h | none (-4.32%) |  |  |  |  |  |  |  | none (-2.58%) | none (-1.48%) |
| 3h | 4.19% (-6.01%) |  |  |  |  |  |  |  |  | 4.26% (-3.50%) |
| 4h | 2.57% (-1.27%) |  |  |  |  |  |  |  |  |  |

## Best 5 per entry timeframe (by test, any train)

### 1m

| setup | test /30d | train /30d | test max DD | trades | coins up |
|---|---|---|---|---|---|
| 1m dot L14/H6 +3h confirm2 long-only | -3.24% | -69.55% | 0.71% | 9 | 1/6 |
| 1m dot L14/H6 +3h stop1% confirm2 long-only | -3.24% | -72.87% | 0.71% | 9 | 1/6 |
| 1m dot L14/H6 +3h stop2% confirm2 long-only | -3.24% | -71.48% | 0.71% | 9 | 1/6 |
| 1m dot L21/H6 +4h confirm2 long-only | -5.27% | -52.03% | 0.25% | 3 | 0/6 |
| 1m dot L21/H6 +4h stop1% confirm2 long-only | -5.27% | -57.57% | 0.25% | 3 | 0/6 |

### 3m

| setup | test /30d | train /30d | test max DD | trades | coins up |
|---|---|---|---|---|---|
| 3m dot L21/H6 +2h stop1% confirm2 long-only | -1.72% | -23.01% | 1.18% | 12 | 2/6 |
| 3m dot L14/H6 +2h stop1% confirm2 long-only | -2.66% | -31.65% | 1.33% | 14 | 1/6 |
| 3m dot L21/H6 +2h stop2% confirm2 long-only | -2.95% | -26.08% | 1.34% | 12 | 2/6 |
| 3m dot L14/H6 +2h confirm2 long-only | -3.11% | -25.17% | 1.39% | 14 | 1/6 |
| 3m dot L14/H6 +2h stop2% confirm2 long-only | -3.11% | -38.70% | 1.39% | 14 | 1/6 |

### 5m

| setup | test /30d | train /30d | test max DD | trades | coins up |
|---|---|---|---|---|---|
| 5m dot L14/H6 +4h stop2% confirm2 long-only | 14.29% | -15.58% | 3.71% | 32 | 4/6 |
| 5m dot L14/H4 +30m confirm2 long-only | 13.33% | -10.91% | 3.25% | 34 | 5/6 |
| 5m dot L14/H6 +4h confirm2 long-only | 12.97% | -11.35% | 4.08% | 32 | 4/6 |
| 5m dot L14/H6 +4h stop1% confirm2 long-only | 12.36% | -16.83% | 4.10% | 33 | 4/6 |
| 5m dot L10/H4 +30m confirm2 long-only | 9.61% | -11.11% | 3.77% | 34 | 4/6 |

### 15m

| setup | test /30d | train /30d | test max DD | trades | coins up |
|---|---|---|---|---|---|
| 15m line L21/H4 +4h stop2% | 9.81% | -28.82% | 15.68% | 242 | 5/6 |
| 15m dot L14/H6 +4h confirm2 long-only | 9.36% | -6.19% | 5.38% | 36 | 5/6 |
| 15m dot L14/H6 +4h confirm2 | 8.73% | -6.90% | 6.44% | 57 | 5/6 |
| 15m dot L10/H6 +4h confirm2 long-only | 8.39% | -6.87% | 4.91% | 38 | 5/6 |
| 15m line L21/H4 +4h stop2% confirm2 | 8.12% | -23.58% | 13.79% | 178 | 5/6 |

### 30m

| setup | test /30d | train /30d | test max DD | trades | coins up |
|---|---|---|---|---|---|
| 30m dot L21/H4 +1h stop1% confirm2 long-only | 3.92% | -1.01% | 7.23% | 55 | 4/6 |
| 30m dot L10/H6 +4h confirm2 | 3.42% | -1.59% | 9.55% | 53 | 4/6 |
| 30m dot L21/H4 +1h stop1% confirm2 | 3.17% | -2.70% | 9.08% | 88 | 4/6 |
| 30m dot L10/H6 +4h confirm2 long-only | 3.10% | -0.16% | 10.22% | 36 | 4/6 |
| 30m dot L21/H4 +1h stop2% confirm2 long-only | 2.61% | 0.21% | 9.00% | 54 | 3/6 |

### 1h

| setup | test /30d | train /30d | test max DD | trades | coins up |
|---|---|---|---|---|---|
| 1h dot L10/H6 +4h confirm2 | 4.37% | -2.54% | 9.28% | 65 | 5/6 |
| 1h dot L10/H6 +2h confirm2 | 2.81% | -1.07% | 14.13% | 79 | 3/6 |
| 1h dot L10/H6 +4h confirm2 long-only | 2.44% | -1.75% | 9.49% | 42 | 4/6 |
| 1h dot L14/H6 +2h confirm2 | 2.13% | -1.77% | 13.63% | 81 | 4/6 |
| 1h dot L14/H6 +4h confirm2 | 1.96% | -1.97% | 11.06% | 66 | 5/6 |

### 2h

| setup | test /30d | train /30d | test max DD | trades | coins up |
|---|---|---|---|---|---|
| 2h line L21/H4 +4h stop2% confirm2 | 4.19% | -1.27% | 25.76% | 244 | 6/6 |
| 2h line L10/H4 +4h stop2% confirm2 | 3.77% | -1.80% | 21.41% | 257 | 5/6 |
| 2h line L21/H4 +3h stop2% confirm2 | 3.64% | -0.85% | 25.99% | 245 | 5/6 |
| 2h line L14/H4 +4h stop2% confirm2 | 3.36% | -1.76% | 24.37% | 253 | 5/6 |
| 2h dot L21/H4 +4h confirm2 long-only | 3.25% | -0.04% | 9.66% | 60 | 5/6 |

### 3h

| setup | test /30d | train /30d | test max DD | trades | coins up |
|---|---|---|---|---|---|
| 3h line L21/H6 +4h confirm2 | 4.26% | 4.16% | 24.74% | 78 | 5/6 |
| 3h line L10/H4 confirm2 | 4.19% | 4.21% | 33.54% | 113 | 3/6 |
| 3h line L14/H6 +4h confirm2 | 3.85% | 4.92% | 25.41% | 81 | 4/6 |
| 3h line L14/H4 confirm2 | 3.61% | 6.05% | 34.93% | 111 | 4/6 |
| 3h line L21/H4 confirm2 | 3.54% | 5.88% | 35.80% | 108 | 3/6 |

### 4h

| setup | test /30d | train /30d | test max DD | trades | coins up |
|---|---|---|---|---|---|
| 4h line L14/H4 | 7.61% | -1.34% | 40.89% | 467 | 6/6 |
| 4h line L21/H4 | 7.56% | -0.73% | 40.98% | 461 | 6/6 |
| 4h line L10/H4 | 6.85% | -2.08% | 46.27% | 480 | 6/6 |
| 4h line L14/H4 confirm2 | 3.59% | -8.25% | 68.64% | 337 | 6/6 |
| 4h line L21/H4 confirm2 | 3.58% | -7.55% | 70.27% | 328 | 6/6 |


## By timeframe (avg test /30d over all setups)

| value | avg test | share positive |
|---|---|---|
| 4h | -1.27% | 23% |
| 2h | -2.80% | 20% |
| 3h | -4.76% | 6% |
| 1h | -6.96% | 4% |
| 30m | -11.81% | 8% |
| 15m | -12.54% | 12% |
| 5m | -39.49% | 7% |
| 3m | -91.55% | 0% |
| 1m | -263.40% | 0% |

## By colour (avg test /30d over all setups)

| value | avg test | share positive |
|---|---|---|
| dot | -49.72% | 9% |
| line | -108.54% | 3% |

## By FSVZO length/harmonics (avg test /30d over all setups)

| value | avg test | share positive |
|---|---|---|
| L21/H4 | -73.12% | 6% |
| L14/H4 | -75.24% | 6% |
| L10/H4 | -78.65% | 6% |
| L21/H6 | -80.62% | 6% |
| L14/H6 | -82.05% | 7% |
| L10/H6 | -85.09% | 5% |

## By higher-timeframe filter (avg test /30d over all setups)

| value | avg test | share positive |
|---|---|---|
| 4h | -33.76% | 15% |
| 3h | -42.07% | 3% |
| 2h | -46.58% | 8% |
| 1h | -87.30% | 3% |
| 30m | -95.44% | 6% |
| none | -99.83% | 4% |
| 15m | -113.21% | 1% |
| 5m | -180.53% | 0% |
| 3m | -299.30% | 0% |

## By trailing stop (avg test /30d over all setups)

| value | avg test | share positive |
|---|---|---|
| 2% | -78.64% | 6% |
| none | -79.00% | 9% |
| 1% | -79.75% | 4% |

## By confirm bars (avg test /30d over all setups)

| value | avg test | share positive |
|---|---|---|
| 2 | -61.67% | 10% |
| 1 | -96.58% | 2% |

## By direction (avg test /30d over all setups)

| value | avg test | share positive |
|---|---|---|
| long-only | -54.99% | 6% |
| long+short | -103.26% | 6% |