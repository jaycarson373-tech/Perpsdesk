# Cheapest hedged volume, live books 2026-12-11T19:41:51.361Z

Leg $150, hold 1h. Desk volume per round trip = 4 x leg. Cost = fees on 4 fills + spreads crossed - funding collected. Negative = paid to trade.
557 markets on 6 venues; 40 coins on 2+ venues checked; 239 tradeable pairs.
Caveats: maker-taker assumes the resting leg fills at the touch with no adverse move (real fill rate < 100%); fees are base tier from config.

## Top 40 (cheapest first)

| coin | pair | style | $ per $1M | fees bp | spread bp | funding bp | basis bp | min 24h vol | min depth |
|---|---|---|---|---|---|---|---|---|---|
| NVDA (RWA) | long qfex / short lighter | maker-taker (maker long) | **3** | 0.00 | 0.23 | 0.10 | 5.1 | 2M | 74k |
| NVDA (RWA) | long lighterrh / short lighter | maker-taker (maker long) | **4** | 0.00 | 0.23 | 0.05 | -1.1 | 16M | 74k |
| ETH | long lighter / short lighterrh | maker-taker (maker short) | **6** | 0.00 | 0.25 | 0.00 | 0.1 | 43M | 206k |
| BTC | long lighter / short lighterrh | maker-taker (maker short) | **15** | 0.00 | 0.64 | 0.04 | 0.2 | 76M | 44k |
| SPY (RWA) | long lighter / short lighterrh | maker-taker (maker long) | **17** | 0.00 | 0.67 | 0.00 | 3.4 | 28M | 66k |
| LIT | long lighter / short lighterrh | maker-taker (maker short) | **17** | 0.00 | 1.09 | 0.42 | 4.4 | 3M | 17k |
| WTI (RWA) | long lighter / short lighterrh | maker-taker (maker short) | **19** | 0.00 | 0.92 | 0.16 | 1.2 | 0M | 276k |
| QQQ (RWA) | long lighter / short lighterrh | maker-taker (maker short) | **19** | 0.00 | 0.78 | 0.00 | 4.5 | 22M | 122k |
| AAPL (RWA) | long qfex / short lighter | maker-taker (maker long) | **20** | 0.00 | 0.85 | 0.05 | -3.8 | 6M | 134k |
| TSLA (RWA) | long qfex / short lighterrh | maker-taker (maker long) | **20** | 0.00 | 0.86 | 0.05 | 6.6 | 7M | 115k |
| NVDA (RWA) | long entropy / short lighter | maker-taker (maker long) | **20** | 0.60 | 0.23 | 0.03 | 3.6 | 19M | 74k |
| NVDA (RWA) | long tradexyz / short lighter | maker-taker (maker long) | **20** | 0.60 | 0.23 | 0.03 | 2.0 | 40M | 74k |
| XAU (RWA) | long lighter / short lighterrh | maker-taker (maker short) | **20** | 0.00 | 0.81 | 0.00 | 3.0 | 27M | 169k |
| AMZN (RWA) | long qfex / short lighter | maker-taker (maker long) | **21** | 0.00 | 0.87 | 0.05 | 2.2 | 9M | 198k |
| AAPL (RWA) | long lighter / short lighterrh | maker-taker (maker short) | **21** | 0.00 | 0.85 | 0.00 | 2.0 | 10M | 134k |
| TSLA (RWA) | long lighter / short lighterrh | maker-taker (maker long) | **21** | 0.00 | 0.86 | 0.00 | 2.0 | 7M | 115k |
| AMZN (RWA) | long lighter / short lighterrh | maker-taker (maker short) | **22** | 0.00 | 0.87 | 0.00 | -1.8 | 8M | 140k |
| HYPE | long lighter / short lighterrh | maker-taker (maker long) | **23** | 0.00 | 0.93 | 0.00 | 1.1 | 6M | 22k |
| SOL | long lighter / short lighterrh | maker-taker (maker short) | **27** | 0.00 | 1.07 | 0.00 | 0.0 | 5M | 55k |
| TSLA (RWA) | long qfex / short lighter | maker-taker (maker long) | **27** | 0.00 | 1.14 | 0.05 | 4.6 | 7M | 158k |
| AAPL (RWA) | long qfex / short lighterrh | maker-taker (maker long) | **28** | 0.00 | 1.17 | 0.05 | -1.8 | 6M | 143k |
| XYZ100 (RWA) | long lighter / short qfex | maker-taker (maker short) | **28** | 0.00 | 1.14 | 0.00 | 3.4 | 27M | 578k |
| AMZN (RWA) | long qfex / short lighterrh | maker-taker (maker long) | **29** | 0.00 | 1.19 | 0.05 | 0.4 | 8M | 140k |
| META (RWA) | long qfex / short lighter | maker-taker (maker long) | **32** | 0.00 | 1.32 | 0.04 | -6.4 | 4M | 60k |
| NATGAS (RWA) | long tradexyz / short ondo | maker-taker (maker short) | **32** | 5.80 | 0.87 | 5.38 | 58.6 | 1M | 9k |
| MSFT (RWA) | long qfex / short lighter | maker-taker (maker long) | **33** | 0.00 | 1.36 | 0.05 | 4.1 | 5M | 134k |
| META (RWA) | long lighter / short lighterrh | maker-taker (maker short) | **33** | 0.00 | 1.32 | 0.00 | 2.6 | 6M | 128k |
| AAPL (RWA) | long entropy / short lighter | maker-taker (maker long) | **33** | 0.60 | 0.85 | 0.13 | -1.4 | 1M | 134k |
| XAG (RWA) | long lighterrh / short lighter | maker-taker (maker long) | **34** | 0.00 | 1.37 | 0.02 | -0.1 | 5M | 51k |
| MSFT (RWA) | long lighter / short lighterrh | maker-taker (maker short) | **34** | 0.00 | 1.36 | 0.00 | -0.7 | 5M | 149k |
| WTI (RWA) | long tradexyz / short lighter | maker-taker (maker long) | **35** | 0.60 | 0.92 | 0.10 | 0.4 | 11M | 321k |
| ZEC | long lighter / short lighterrh | maker-taker (maker short) | **36** | 0.00 | 1.42 | 0.00 | -1.7 | 4M | 61k |
| AAPL (RWA) | long lighter / short tradexyz | maker-taker (maker short) | **36** | 0.60 | 0.85 | 0.02 | 0.3 | 12M | 134k |
| TSLA (RWA) | long lighterrh / short tradexyz | maker-taker (maker short) | **36** | 0.60 | 0.86 | 0.02 | -5.4 | 7M | 115k |
| PLTR (RWA) | long lighter / short lighterrh | maker-taker (maker short) | **36** | 0.00 | 1.44 | 0.00 | -1.1 | 1M | 61k |
| GOOGL (RWA) | long qfex / short lighter | maker-taker (maker long) | **36** | 0.00 | 1.49 | 0.05 | 3.4 | 8M | 169k |
| AMZN (RWA) | long lighter / short tradexyz | maker-taker (maker short) | **36** | 0.60 | 0.87 | 0.02 | -1.4 | 9M | 198k |
| GOOGL (RWA) | long lighter / short lighterrh | maker-taker (maker short) | **37** | 0.00 | 1.49 | 0.00 | 0.4 | 10M | 168k |
| NVDA (RWA) | long qfex / short lighterrh | maker-taker (maker long) | **38** | 0.00 | 1.56 | 0.05 | 6.2 | 2M | 162k |
| XYZ100 (RWA) | long tradexyz / short lighter | maker-taker (maker long) | **38** | 0.60 | 1.14 | 0.22 | 2.3 | 77M | 578k |

## Best coin per venue pair

| coin | pair | style | $ per $1M | fees bp | spread bp | funding bp | basis bp | min 24h vol | min depth |
|---|---|---|---|---|---|---|---|---|---|
| NVDA (RWA) | long qfex / short lighter | maker-taker (maker long) | **3** | 0.00 | 0.23 | 0.10 | 5.1 | 2M | 74k |
| NVDA (RWA) | long lighterrh / short lighter | maker-taker (maker long) | **4** | 0.00 | 0.23 | 0.05 | -1.1 | 16M | 74k |
| TSLA (RWA) | long qfex / short lighterrh | maker-taker (maker long) | **20** | 0.00 | 0.86 | 0.05 | 6.6 | 7M | 115k |
| NVDA (RWA) | long entropy / short lighter | maker-taker (maker long) | **20** | 0.60 | 0.23 | 0.03 | 3.6 | 19M | 74k |
| NVDA (RWA) | long tradexyz / short lighter | maker-taker (maker long) | **20** | 0.60 | 0.23 | 0.03 | 2.0 | 40M | 74k |
| NATGAS (RWA) | long tradexyz / short ondo | maker-taker (maker short) | **32** | 5.80 | 0.87 | 5.38 | 58.6 | 1M | 9k |
| TSLA (RWA) | long lighterrh / short tradexyz | maker-taker (maker short) | **36** | 0.60 | 0.86 | 0.02 | -5.4 | 7M | 115k |
| AAPL (RWA) | long entropy / short lighterrh | maker-taker (maker long) | **41** | 0.60 | 1.17 | 0.13 | 0.6 | 1M | 143k |
| MU (RWA) | long qfex / short tradexyz | maker-taker (maker long) | **47** | 1.80 | 0.15 | 0.07 | 2.1 | 3M | 107k |
| MU (RWA) | long entropy / short tradexyz | maker-taker (maker long) | **64** | 2.40 | 0.15 | 0.00 | 0.5 | 0M | 51k |
| AAPL (RWA) | long entropy / short qfex | maker-taker (maker short) | **65** | 1.80 | 0.88 | 0.08 | 2.3 | 1M | 247k |
| ETH | long lighter / short ondo | maker-taker (maker short) | **102** | 4.00 | 0.25 | 0.18 | -7.9 | 2M | 766k |
| SPY (RWA) | long lighterrh / short ondo | maker-taker (maker short) | **116** | 4.00 | 0.67 | 0.02 | 2.4 | 1M | 163k |
| AAPL (RWA) | long entropy / short ondo | maker-taker (maker short) | **163** | 5.80 | 0.88 | 0.15 | 0.0 | 1M | 247k |
| MSFT (RWA) | long qfex / short ondo | maker-taker (maker short) | **179** | 7.00 | 0.23 | 0.08 | 0.5 | 1M | 134k |

## RWA / stock pairs (Robinhood-chain style)

| coin | pair | style | $ per $1M | fees bp | spread bp | funding bp | basis bp | min 24h vol | min depth |
|---|---|---|---|---|---|---|---|---|---|
| NVDA (RWA) | long qfex / short lighter | maker-taker (maker long) | **3** | 0.00 | 0.23 | 0.10 | 5.1 | 2M | 74k |
| NVDA (RWA) | long lighterrh / short lighter | maker-taker (maker long) | **4** | 0.00 | 0.23 | 0.05 | -1.1 | 16M | 74k |
| SPY (RWA) | long lighter / short lighterrh | maker-taker (maker long) | **17** | 0.00 | 0.67 | 0.00 | 3.4 | 28M | 66k |
| WTI (RWA) | long lighter / short lighterrh | maker-taker (maker short) | **19** | 0.00 | 0.92 | 0.16 | 1.2 | 0M | 276k |
| QQQ (RWA) | long lighter / short lighterrh | maker-taker (maker short) | **19** | 0.00 | 0.78 | 0.00 | 4.5 | 22M | 122k |
| AAPL (RWA) | long qfex / short lighter | maker-taker (maker long) | **20** | 0.00 | 0.85 | 0.05 | -3.8 | 6M | 134k |
| TSLA (RWA) | long qfex / short lighterrh | maker-taker (maker long) | **20** | 0.00 | 0.86 | 0.05 | 6.6 | 7M | 115k |
| NVDA (RWA) | long entropy / short lighter | maker-taker (maker long) | **20** | 0.60 | 0.23 | 0.03 | 3.6 | 19M | 74k |
| NVDA (RWA) | long tradexyz / short lighter | maker-taker (maker long) | **20** | 0.60 | 0.23 | 0.03 | 2.0 | 40M | 74k |
| XAU (RWA) | long lighter / short lighterrh | maker-taker (maker short) | **20** | 0.00 | 0.81 | 0.00 | 3.0 | 27M | 169k |
| AMZN (RWA) | long qfex / short lighter | maker-taker (maker long) | **21** | 0.00 | 0.87 | 0.05 | 2.2 | 9M | 198k |
| AAPL (RWA) | long lighter / short lighterrh | maker-taker (maker short) | **21** | 0.00 | 0.85 | 0.00 | 2.0 | 10M | 134k |
| TSLA (RWA) | long lighter / short lighterrh | maker-taker (maker long) | **21** | 0.00 | 0.86 | 0.00 | 2.0 | 7M | 115k |
| AMZN (RWA) | long lighter / short lighterrh | maker-taker (maker short) | **22** | 0.00 | 0.87 | 0.00 | -1.8 | 8M | 140k |
| TSLA (RWA) | long qfex / short lighter | maker-taker (maker long) | **27** | 0.00 | 1.14 | 0.05 | 4.6 | 7M | 158k |
| AAPL (RWA) | long qfex / short lighterrh | maker-taker (maker long) | **28** | 0.00 | 1.17 | 0.05 | -1.8 | 6M | 143k |
| XYZ100 (RWA) | long lighter / short qfex | maker-taker (maker short) | **28** | 0.00 | 1.14 | 0.00 | 3.4 | 27M | 578k |
| AMZN (RWA) | long qfex / short lighterrh | maker-taker (maker long) | **29** | 0.00 | 1.19 | 0.05 | 0.4 | 8M | 140k |
| META (RWA) | long qfex / short lighter | maker-taker (maker long) | **32** | 0.00 | 1.32 | 0.04 | -6.4 | 4M | 60k |
| NATGAS (RWA) | long tradexyz / short ondo | maker-taker (maker short) | **32** | 5.80 | 0.87 | 5.38 | 58.6 | 1M | 9k |

## Taker-only (no fill risk)

| coin | pair | style | $ per $1M | fees bp | spread bp | funding bp | basis bp | min 24h vol | min depth |
|---|---|---|---|---|---|---|---|---|---|

