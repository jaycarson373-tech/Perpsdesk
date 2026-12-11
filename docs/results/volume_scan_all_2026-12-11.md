# Cheapest hedged volume, live books 2026-12-11T19:39:47.536Z

Leg $150, hold 1h. Desk volume per round trip = 4 x leg. Cost = fees on 4 fills + spreads crossed - funding collected. Negative = paid to trade.
3278 markets on 20 venues; 40 coins on 2+ venues checked; 2230 tradeable pairs.
Caveats: maker-taker assumes the resting leg fills at the touch with no adverse move (real fill rate < 100%); fees are base tier from config.

## Top 40 (cheapest first)

| coin | pair | style | $ per $1M | fees bp | spread bp | funding bp | basis bp | min 24h vol | min depth |
|---|---|---|---|---|---|---|---|---|---|
| XMR | long risex / short lighterrh | maker-taker (maker long) | **-122** | 2.00 | 1.09 | 7.98 | -12.3 | 0M | 12k |
| XMR | long risex / short grvt | maker-taker (maker short) | **-92** | 5.98 | 2.79 | 12.43 | -17.5 | 1M | 132k |
| XMR | long lighterrh / short grvt | maker-taker (maker short) | **-85** | -0.02 | 1.09 | 4.45 | -5.2 | 0M | 12k |
| XMR | long risex / short aster | maker-taker (maker short) | **-72** | 6.00 | 2.79 | 11.65 | -19.2 | 1M | 81k |
| XMR | long lighterrh / short aster | maker-taker (maker short) | **-65** | 0.00 | 1.09 | 3.67 | -6.9 | 0M | 12k |
| XMR | long risex / short lighter | maker-taker (maker long) | **-58** | 2.00 | 4.84 | 9.15 | -5.7 | 6M | 25k |
| NATGAS (RWA) | long tradexyz / short paradex | maker-taker (maker short) | **-37** | 1.80 | 0.29 | 3.57 | 6.1 | 37M | 0k |
| NATGAS (RWA) | long tradexyz / short aster | maker-taker (maker short) | **-37** | 1.80 | 0.29 | 3.56 | 54.9 | 2M | 83k |
| XMR | long risex / short txflow | maker-taker (maker long) | **-29** | 11.00 | 0.62 | 12.76 | -29.3 | 7M | 12k |
| XMR | long risex / short hyperliquid | maker-taker (maker short) | **-23** | 9.00 | 2.79 | 12.71 | -21.6 | 7M | 15k |
| BRENTOIL (RWA) | long txflow / short lighter | maker-taker (maker long) | **-18** | 3.00 | 1.21 | 4.91 | -3.6 | 7M | 191k |
| XMR | long lighterrh / short txflow | maker-taker (maker short) | **-17** | 3.00 | 1.09 | 4.79 | -17.0 | 0M | 12k |
| XMR | long lighterrh / short hyperliquid | maker-taker (maker short) | **-16** | 3.00 | 1.09 | 4.74 | -9.2 | 0M | 12k |
| XMR | long risex / short popdex | maker-taker (maker long) | **-3** | 8.40 | 3.11 | 11.63 | -10.4 | 0M | 209k |
| XMR | long lighterrh / short lighter | maker-taker (maker short) | **-2** | 0.00 | 1.09 | 1.17 | 6.6 | 0M | 12k |
| XMR | long risex / short real | maker-taker (maker short) | **-1** | 6.00 | 2.79 | 8.85 | 21.3 | 7M | 51k |
| BTC | long lighter / short extended | maker-taker (maker short) | **2** | 0.00 | 0.21 | 0.13 | -7.5 | 76M | 44k |
| XMR | long extended / short lighterrh | maker-taker (maker long) | **4** | 0.00 | 1.09 | 0.94 | 1.7 | 0M | 12k |
| SOL | long real / short lighter | maker-taker (maker long) | **4** | 0.00 | 0.18 | 0.03 | -4.6 | 42M | 104k |
| SOL | long lighter / short grvt | maker-taker (maker short) | **4** | -0.02 | 0.18 | 0.01 | 1.7 | 23M | 104k |
| BTC | long lighter / short paradex | maker-taker (maker short) | **4** | 0.00 | 0.21 | 0.06 | -5.8 | 756M | 44k |
| ETH | long lighter / short extended | maker-taker (maker short) | **4** | 0.00 | 0.35 | 0.18 | -7.0 | 13M | 454k |
| SOL | long lighter / short extended | maker-taker (maker short) | **4** | 0.00 | 0.18 | 0.01 | -7.7 | 3M | 104k |
| BTC | long lighter / short aster | maker-taker (maker short) | **4** | 0.00 | 0.21 | 0.04 | 0.6 | 487M | 44k |
| SOL | long lighter / short aster | maker-taker (maker short) | **4** | 0.00 | 0.18 | 0.01 | 2.0 | 42M | 104k |
| BTC | long lighter / short grvt | maker-taker (maker short) | **4** | -0.02 | 0.21 | 0.02 | 0.7 | 108M | 44k |
| SOL | long lighter / short paradex | maker-taker (maker short) | **4** | 0.00 | 0.18 | 0.00 | -6.1 | 42M | 104k |
| BTC | long lighter / short lighterrh | maker-taker (maker short) | **4** | 0.00 | 0.21 | 0.04 | -0.0 | 76M | 44k |
| SOL | long lighter / short lighterrh | maker-taker (maker short) | **4** | 0.00 | 0.18 | 0.00 | 0.0 | 4M | 104k |
| BTC | long lighter / short real | maker-taker (maker short) | **5** | 0.00 | 0.21 | 0.01 | 5.5 | 756M | 44k |
| XMR | long lighterrh / short real | maker-taker (maker short) | **5** | 0.00 | 1.09 | 0.87 | 33.6 | 0M | 12k |
| ETH | long lighter / short grvt | maker-taker (maker short) | **6** | -0.02 | 0.35 | 0.07 | 0.9 | 65M | 454k |
| ETH | long lighter / short paradex | maker-taker (maker short) | **7** | 0.00 | 0.35 | 0.08 | -3.8 | 188M | 360k |
| XAU (RWA) | long grvt / short lighter | maker-taker (maker long) | **7** | -0.02 | 0.35 | 0.04 | -11.9 | 3M | 81k |
| XAU (RWA) | long aster / short lighter | maker-taker (maker long) | **8** | 0.00 | 0.35 | 0.04 | -11.6 | 5M | 81k |
| BRENTOIL (RWA) | long aster / short lighter | maker-taker (maker long) | **8** | 0.00 | 1.21 | 0.89 | -13.3 | 2M | 191k |
| ETH | long lighter / short aster | maker-taker (maker short) | **8** | 0.00 | 0.35 | 0.02 | 0.7 | 188M | 454k |
| XAU (RWA) | long extended / short lighter | maker-taker (maker long) | **8** | 0.00 | 0.35 | 0.02 | 0.4 | 16M | 81k |
| ETH | long lighter / short real | maker-taker (maker short) | **9** | 0.00 | 0.35 | 0.00 | 5.8 | 188M | 454k |
| ETH | long lighter / short lighterrh | maker-taker (maker short) | **9** | 0.00 | 0.35 | 0.00 | -0.3 | 43M | 91k |

## Best coin per venue pair

| coin | pair | style | $ per $1M | fees bp | spread bp | funding bp | basis bp | min 24h vol | min depth |
|---|---|---|---|---|---|---|---|---|---|
| XMR | long risex / short lighterrh | maker-taker (maker long) | **-122** | 2.00 | 1.09 | 7.98 | -12.3 | 0M | 12k |
| XMR | long risex / short grvt | maker-taker (maker short) | **-92** | 5.98 | 2.79 | 12.43 | -17.5 | 1M | 132k |
| XMR | long lighterrh / short grvt | maker-taker (maker short) | **-85** | -0.02 | 1.09 | 4.45 | -5.2 | 0M | 12k |
| XMR | long risex / short aster | maker-taker (maker short) | **-72** | 6.00 | 2.79 | 11.65 | -19.2 | 1M | 81k |
| XMR | long lighterrh / short aster | maker-taker (maker short) | **-65** | 0.00 | 1.09 | 3.67 | -6.9 | 0M | 12k |
| XMR | long risex / short lighter | maker-taker (maker long) | **-58** | 2.00 | 4.84 | 9.15 | -5.7 | 6M | 25k |
| NATGAS (RWA) | long tradexyz / short paradex | maker-taker (maker short) | **-37** | 1.80 | 0.29 | 3.57 | 6.1 | 37M | 0k |
| NATGAS (RWA) | long tradexyz / short aster | maker-taker (maker short) | **-37** | 1.80 | 0.29 | 3.56 | 54.9 | 2M | 83k |
| XMR | long risex / short txflow | maker-taker (maker long) | **-29** | 11.00 | 0.62 | 12.76 | -29.3 | 7M | 12k |
| XMR | long risex / short hyperliquid | maker-taker (maker short) | **-23** | 9.00 | 2.79 | 12.71 | -21.6 | 7M | 15k |
| BRENTOIL (RWA) | long txflow / short lighter | maker-taker (maker long) | **-18** | 3.00 | 1.21 | 4.91 | -3.6 | 7M | 191k |
| XMR | long lighterrh / short txflow | maker-taker (maker short) | **-17** | 3.00 | 1.09 | 4.79 | -17.0 | 0M | 12k |
| XMR | long lighterrh / short hyperliquid | maker-taker (maker short) | **-16** | 3.00 | 1.09 | 4.74 | -9.2 | 0M | 12k |
| XMR | long risex / short popdex | maker-taker (maker long) | **-3** | 8.40 | 3.11 | 11.63 | -10.4 | 0M | 209k |
| XMR | long lighterrh / short lighter | maker-taker (maker short) | **-2** | 0.00 | 1.09 | 1.17 | 6.6 | 0M | 12k |
| XMR | long risex / short real | maker-taker (maker short) | **-1** | 6.00 | 2.79 | 8.85 | 21.3 | 7M | 51k |
| BTC | long lighter / short extended | maker-taker (maker short) | **2** | 0.00 | 0.21 | 0.13 | -7.5 | 76M | 44k |
| XMR | long extended / short lighterrh | maker-taker (maker long) | **4** | 0.00 | 1.09 | 0.94 | 1.7 | 0M | 12k |
| SOL | long real / short lighter | maker-taker (maker long) | **4** | 0.00 | 0.18 | 0.03 | -4.6 | 42M | 104k |
| SOL | long lighter / short grvt | maker-taker (maker short) | **4** | -0.02 | 0.18 | 0.01 | 1.7 | 23M | 104k |
| BTC | long lighter / short paradex | maker-taker (maker short) | **4** | 0.00 | 0.21 | 0.06 | -5.8 | 756M | 44k |
| BTC | long lighter / short aster | maker-taker (maker short) | **4** | 0.00 | 0.21 | 0.04 | 0.6 | 487M | 44k |
| XMR | long lighterrh / short real | maker-taker (maker short) | **5** | 0.00 | 1.09 | 0.87 | 33.6 | 0M | 12k |
| BRENTOIL (RWA) | long txflow / short tradexyz | maker-taker (maker long) | **9** | 4.80 | 0.12 | 4.55 | -5.9 | 85M | 289k |
| XMR | long risex / short pacifica | maker-taker (maker short) | **13** | 9.00 | 2.79 | 11.28 | -16.9 | 0M | 29k |
| NATGAS (RWA) | long tradexyz / short ondo | maker-taker (maker short) | **18** | 5.80 | 0.29 | 5.39 | 70.8 | 1M | 9k |
| XYZ100 (RWA) | long tradexyz / short lighter | maker-taker (maker long) | **19** | 0.60 | 0.38 | 0.21 | 2.7 | 77M | 843k |
| XMR | long lighterrh / short pacifica | maker-taker (maker short) | **20** | 3.00 | 1.09 | 3.30 | -4.6 | 0M | 12k |
| XMR | long paradex / short lighterrh | maker-taker (maker long) | **21** | 0.00 | 1.09 | 0.26 | 9.5 | 0M | 2k |
| XMR | long risex / short paradex | maker-taker (maker short) | **27** | 6.00 | 2.79 | 7.72 | -21.8 | 7M | 2k |
| BTC | long lighter / short phoenix | maker-taker (maker short) | **27** | 1.00 | 0.21 | 0.13 | 5.6 | 12M | 44k |
| MU (RWA) | long lighterrh / short tradexyz | maker-taker (maker short) | **38** | 0.60 | 0.92 | 0.02 | -0.5 | 4M | 149k |
| XMR | long nado / short lighterrh | maker-taker (maker long) | **38** | 2.00 | 1.09 | 1.57 | 113.6 | 0M | 12k |
| XMR | long risex / short extended | maker-taker (maker short) | **44** | 6.00 | 2.79 | 7.04 | -14.0 | 2M | 91k |
| CRCL (RWA) | long grvt / short tradexyz | maker-taker (maker long) | **49** | 1.78 | 0.22 | 0.06 | -10.8 | 1M | 102k |
| BTC | long imperial / short extended | maker-taker (maker short) | **51** | 2.00 | 0.15 | 0.12 | -6.8 | 17M | 259k |
| BTC | long nado / short lighter | maker-taker (maker long) | **52** | 2.00 | 0.21 | 0.12 | -2.0 | 136M | 44k |
| BTC | long imperial / short paradex | maker-taker (maker short) | **53** | 2.00 | 0.15 | 0.05 | -5.1 | 17M | 154k |
| BTC | long imperial / short aster | maker-taker (maker short) | **53** | 2.00 | 0.15 | 0.03 | 1.2 | 17M | 259k |
| BTC | long imperial / short grvt | maker-taker (maker short) | **53** | 1.98 | 0.15 | 0.01 | 1.4 | 17M | 259k |
| BTC | long imperial / short lighterrh | maker-taker (maker short) | **53** | 2.00 | 0.15 | 0.03 | 0.7 | 17M | 199k |
| BTC | long lighter / short imperial | maker-taker (maker long) | **54** | 2.00 | 0.15 | 0.01 | -0.7 | 17M | 44k |
| BTC | long imperial / short real | maker-taker (maker short) | **54** | 2.00 | 0.15 | 0.00 | 6.2 | 17M | 259k |
| ETH | long lighterrh / short phoenix | maker-taker (maker short) | **59** | 1.00 | 1.53 | 0.17 | 2.2 | 2M | 91k |
| XMR | long risex / short backpack | maker-taker (maker short) | **64** | 10.00 | 2.79 | 10.24 | -7.0 | 7M | 57k |
| XAG (RWA) | long extended / short tradexyz | maker-taker (maker long) | **67** | 1.80 | 0.92 | 0.03 | 3.7 | 10M | 1356k |
| XMR | long lighterrh / short backpack | maker-taker (maker short) | **71** | 4.00 | 1.09 | 2.26 | 5.4 | 0M | 12k |
| QQQ (RWA) | long lighterrh / short arcus | maker-taker (maker short) | **73** | 3.00 | 0.62 | 0.69 | -0.9 | 24M | 204k |
| BTC | long imperial / short phoenix | maker-taker (maker short) | **76** | 3.00 | 0.15 | 0.12 | 6.2 | 12M | 259k |
| BTC | long lighter / short arcus | maker-taker (maker short) | **77** | 3.00 | 0.21 | 0.13 | -4.2 | 18M | 44k |
| BTC | long lighter / short hyperliquid | maker-taker (maker short) | **79** | 3.00 | 0.21 | 0.07 | -0.0 | 756M | 44k |
| SOL | long lighter / short pacifica | maker-taker (maker short) | **79** | 3.00 | 0.18 | 0.01 | 3.7 | 20M | 9k |
| BRENTOIL (RWA) | long risex / short tradexyz | maker-taker (maker long) | **86** | 3.80 | 0.12 | 0.47 | -11.9 | 1M | 289k |
| SKHY (RWA) | long tradexyz / short phoenix | maker-taker (maker short) | **87** | 2.80 | 0.78 | 0.08 | 2.3 | 0M | 480k |
| XMR | long lighterrh / short popdex | maker-taker (maker short) | **96** | 6.40 | 1.09 | 3.65 | 2.0 | 0M | 12k |
| XMR | long extended / short txflow | maker-taker (maker long) | **97** | 9.00 | 0.62 | 5.72 | -15.3 | 2M | 12k |
| SOL | long risex / short imperial | maker-taker (maker long) | **99** | 4.00 | 0.18 | 0.22 | 6.3 | 1M | 451k |
| GOOGL (RWA) | long tradexyz / short nado | maker-taker (maker short) | **100** | 3.80 | 0.37 | 0.17 | 12.4 | 0M | 533k |
| BTC | long nado / short imperial | maker-taker (maker long) | **101** | 4.00 | 0.15 | 0.13 | -2.7 | 17M | 259k |
| BTC | long real / short extended | maker-taker (maker short) | **101** | 3.80 | 0.34 | 0.12 | -13.0 | 76M | 1010k |
| BTC | long lighter / short ondo | maker-taker (maker short) | **102** | 4.00 | 0.21 | 0.13 | -7.1 | 4M | 44k |
| BTC | long real / short aster | maker-taker (maker short) | **103** | 3.80 | 0.34 | 0.03 | -5.0 | 487M | 1010k |
| BTC | long real / short grvt | maker-taker (maker short) | **103** | 3.78 | 0.34 | 0.01 | -4.8 | 108M | 1010k |
| ETH | long lighter / short backpack | maker-taker (maker short) | **104** | 4.00 | 0.35 | 0.18 | -5.3 | 188M | 454k |
| XMR | long extended / short grvt | maker-taker (maker short) | **106** | 4.98 | 4.65 | 5.39 | -3.5 | 1M | 91k |
| XMR | long risex / short nado | maker-taker (maker short) | **110** | 8.00 | 2.79 | 6.41 | -124.5 | 1M | 209k |
| QQQ (RWA) | long lighterrh / short ondo | maker-taker (maker short) | **115** | 4.00 | 0.62 | 0.02 | -3.1 | 1M | 204k |
| AAPL (RWA) | long tradexyz / short arcus | maker-taker (maker short) | **121** | 4.80 | 0.29 | 0.26 | -0.9 | 2M | 583k |
| XMR | long extended / short popdex | maker-taker (maker long) | **123** | 6.40 | 3.11 | 4.59 | 3.6 | 0M | 91k |
| XAG (RWA) | long extended / short aster | maker-taker (maker short) | **125** | 5.00 | 0.23 | 0.23 | 13.1 | 3M | 1279k |
| BTC | long real / short phoenix | maker-taker (maker short) | **126** | 4.80 | 0.34 | 0.11 | 0.0 | 12M | 1010k |
| BTC | long imperial / short arcus | maker-taker (maker short) | **126** | 5.00 | 0.15 | 0.12 | -3.5 | 17M | 259k |
| BTC | long imperial / short hyperliquid | maker-taker (maker short) | **127** | 5.00 | 0.15 | 0.06 | 0.7 | 17M | 259k |
| BTC | long pacifica / short imperial | maker-taker (maker long) | **128** | 5.00 | 0.15 | 0.05 | -1.2 | 17M | 259k |
| BTC | long imperial / short txflow | maker-taker (maker short) | **128** | 5.00 | 0.15 | 0.03 | -5.3 | 17M | 25k |
| BTC | long paradex / short extended | maker-taker (maker long) | **129** | 5.00 | 0.21 | 0.07 | -1.7 | 76M | 154k |
| XMR | long nado / short txflow | maker-taker (maker long) | **132** | 11.00 | 0.62 | 6.36 | 96.4 | 1M | 12k |
| XMR | long risex / short edgex | maker-taker (maker short) | **136** | 14.00 | 2.79 | 11.35 | -19.8 | 1M | 188k |
| NVDA (RWA) | long tradexyz / short pacifica | maker-taker (maker short) | **138** | 4.80 | 0.78 | 0.06 | 2.3 | 1M | 37k |
| XMR | long paradex / short popdex | maker-taker (maker long) | **140** | 6.40 | 3.11 | 3.91 | 11.4 | 0M | 2k |
| XMR | long lighterrh / short edgex | maker-taker (maker short) | **143** | 8.00 | 1.09 | 3.38 | -7.4 | 0M | 12k |
| BTC | long nado / short real | maker-taker (maker long) | **150** | 5.80 | 0.34 | 0.13 | 3.6 | 136M | 1010k |
| BTC | long imperial / short ondo | maker-taker (maker short) | **151** | 6.00 | 0.15 | 0.12 | -6.4 | 4M | 259k |
| HYPE | long phoenix / short extended | maker-taker (maker long) | **153** | 6.00 | 0.17 | 0.07 | -8.7 | 0M | 488k |
| BTC | long backpack / short imperial | maker-taker (maker long) | **153** | 6.00 | 0.15 | 0.01 | 6.7 | 17M | 259k |
| XMR | long nado / short popdex | maker-taker (maker long) | **157** | 8.40 | 3.11 | 5.22 | 115.5 | 0M | 219k |
| XMR | long extended / short hyperliquid | maker-taker (maker long) | **161** | 9.00 | 3.13 | 5.68 | -7.6 | 2M | 15k |
| BTC | long lighter / short popdex | maker-taker (maker short) | **163** | 6.40 | 0.21 | 0.08 | 1.3 | 195M | 44k |
| XMR | long real / short popdex | maker-taker (maker long) | **168** | 6.40 | 3.11 | 2.78 | -31.6 | 0M | 51k |
| BTC | long grvt / short popdex | maker-taker (maker long) | **169** | 6.38 | 0.43 | 0.06 | 0.5 | 108M | 4744k |
| BTC | long aster / short popdex | maker-taker (maker long) | **170** | 6.40 | 0.43 | 0.04 | 0.7 | 195M | 1246k |
| WTI (RWA) | long grvt / short nado | maker-taker (maker long) | **171** | 6.98 | 0.13 | 0.28 | 5.3 | 0M | 195k |
| ETH | long nado / short extended | maker-taker (maker short) | **172** | 7.00 | 0.07 | 0.20 | -9.5 | 13M | 1085k |
| WTI (RWA) | long aster / short nado | maker-taker (maker long) | **173** | 7.00 | 0.13 | 0.22 | 1.7 | 1M | 195k |
| ZEC | long nado / short paradex | maker-taker (maker short) | **174** | 7.00 | 0.14 | 0.19 | -19.1 | 6M | 13k |
| BRENTOIL (RWA) | long txflow / short popdex | maker-taker (maker long) | **174** | 9.40 | 1.69 | 4.13 | 5.4 | 1M | 715k |
| BTC | long real / short arcus | maker-taker (maker short) | **176** | 6.80 | 0.34 | 0.11 | -9.7 | 18M | 1010k |
| BTC | long real / short hyperliquid | maker-taker (maker short) | **177** | 6.80 | 0.34 | 0.06 | -5.6 | 2726M | 1010k |
| ETH | long real / short pacifica | maker-taker (maker short) | **177** | 6.80 | 0.42 | 0.13 | -5.2 | 146M | 305k |
| XMR | long paradex / short hyperliquid | maker-taker (maker long) | **178** | 9.00 | 3.13 | 5.00 | 0.2 | 26M | 2k |
| ETH | long risex / short phoenix | maker-taker (maker short) | **179** | 7.00 | 0.44 | 0.30 | 4.5 | 2M | 1257k |
| BRENTOIL (RWA) | long txflow / short aster | maker-taker (maker short) | **185** | 9.00 | 2.41 | 4.02 | 9.6 | 2M | 430k |
| BTC | long grvt / short phoenix | maker-taker (maker long) | **188** | 6.98 | 0.64 | 0.10 | 4.8 | 12M | 2647k |
| BTC | long aster / short phoenix | maker-taker (maker long) | **189** | 7.00 | 0.64 | 0.08 | 5.0 | 12M | 1246k |
| BTC | long paradex / short phoenix | maker-taker (maker long) | **189** | 7.00 | 0.64 | 0.07 | 11.4 | 12M | 154k |
| BTC | long popdex / short phoenix | maker-taker (maker short) | **195** | 7.40 | 0.43 | 0.05 | 4.3 | 12M | 2647k |
| XMR | long nado / short hyperliquid | maker-taker (maker long) | **196** | 11.00 | 3.13 | 6.31 | 104.2 | 1M | 15k |
| NVDA (RWA) | long lighter / short edgex | maker-taker (maker short) | **196** | 8.00 | 0.93 | 1.10 | -8.2 | 7M | 70k |
| ETH | long nado / short phoenix | maker-taker (maker short) | **197** | 8.00 | 0.07 | 0.19 | -0.6 | 2M | 1085k |
| BRENTOIL (RWA) | long popdex / short tradexyz | maker-taker (maker long) | **198** | 8.20 | 0.12 | 0.41 | -11.3 | 1M | 289k |
| BTC | long grvt / short aster | maker-taker (maker long) | **200** | 7.98 | 0.02 | 0.02 | -0.2 | 108M | 1246k |
| BTC | long aster / short paradex | maker-taker (maker short) | **200** | 8.00 | 0.02 | 0.02 | -6.4 | 487M | 154k |
| BTC | long real / short ondo | maker-taker (maker short) | **201** | 7.80 | 0.34 | 0.11 | -12.6 | 4M | 1010k |
| BTC | long pacifica / short extended | maker-taker (maker short) | **201** | 8.00 | 0.21 | 0.17 | -8.0 | 76M | 492k |
| HYPE | long paradex / short pacifica | maker-taker (maker long) | **203** | 8.00 | 0.17 | 0.06 | 7.6 | 10M | 25k |
| ZEC | long pacifica / short grvt | maker-taker (maker short) | **203** | 7.98 | 0.14 | 0.00 | 1.9 | 2M | 35k |
| BTC | long pacifica / short aster | maker-taker (maker short) | **203** | 8.00 | 0.21 | 0.08 | 0.1 | 311M | 492k |
| HYPE | long extended / short arcus | maker-taker (maker short) | **203** | 8.00 | 0.17 | 0.04 | 2.4 | 1M | 993k |
| BTC | long imperial / short popdex | maker-taker (maker short) | **212** | 8.40 | 0.15 | 0.07 | 2.0 | 17M | 259k |
| QQQ (RWA) | long aster / short arcus | maker-taker (maker long) | **218** | 9.00 | 0.44 | 0.73 | -11.7 | 1M | 816k |
| QQQ (RWA) | long grvt / short arcus | maker-taker (maker long) | **218** | 8.98 | 0.44 | 0.71 | -12.7 | 0M | 499k |
| XAU (RWA) | long grvt / short txflow | maker-taker (maker long) | **222** | 8.98 | 0.03 | 0.13 | -7.1 | 3M | 76k |
| XRP | long hyperliquid / short grvt | maker-taker (maker short) | **224** | 8.98 | 0.13 | 0.16 | 0.9 | 28M | 153k |
| BTC | long paradex / short arcus | maker-taker (maker long) | **224** | 9.00 | 0.02 | 0.07 | 1.7 | 18M | 154k |
| BTC | long grvt / short paradex | maker-taker (maker short) | **225** | 9.00 | 0.02 | 0.04 | -6.6 | 108M | 154k |
| BTC | long grvt / short edgex | maker-taker (maker long) | **226** | 8.98 | 0.15 | 0.10 | -7.5 | 108M | 4744k |
| BTC | long real / short edgex | maker-taker (maker long) | **226** | 9.00 | 0.15 | 0.11 | -12.3 | 151M | 1010k |
| BTC | long pacifica / short phoenix | maker-taker (maker short) | **226** | 9.00 | 0.21 | 0.16 | 5.1 | 12M | 492k |
| BTC | long aster / short edgex | maker-taker (maker long) | **227** | 9.00 | 0.15 | 0.08 | -7.3 | 151M | 1246k |
| ZEC | long hyperliquid / short aster | maker-taker (maker short) | **227** | 9.00 | 0.14 | 0.07 | 4.1 | 4M | 65k |
| BTC | long backpack / short extended | maker-taker (maker long) | **227** | 9.00 | 0.21 | 0.13 | -0.2 | 76M | 4691k |
| BTC | long paradex / short edgex | maker-taker (maker long) | **227** | 9.00 | 0.15 | 0.07 | -0.9 | 151M | 154k |
| SPY (RWA) | long arcus / short risex | maker-taker (maker long) | **228** | 9.00 | 0.14 | 0.01 | 15.6 | 6M | 749k |
| BTC | long edgex / short extended | maker-taker (maker short) | **229** | 9.00 | 0.15 | 0.00 | -0.8 | 76M | 6566k |
| ASTER | long backpack / short aster | maker-taker (maker short) | **230** | 10.00 | 0.26 | 1.07 | 45.2 | 9M | 113k |
| BTC | long ondo / short extended | maker-taker (maker long) | **230** | 9.00 | 0.21 | 0.00 | -0.4 | 4M | 2201k |
| ASTER | long backpack / short grvt | maker-taker (maker short) | **231** | 9.98 | 0.26 | 1.00 | 10.2 | 4M | 113k |
| NVDA (RWA) | long tradexyz / short edgex | maker-taker (maker short) | **236** | 9.80 | 0.78 | 1.13 | -3.0 | 7M | 174k |
| QQQ (RWA) | long nado / short arcus | maker-taker (maker short) | **240** | 10.00 | 0.16 | 0.57 | -10.2 | 1M | 1095k |
| BTC | long pacifica / short popdex | maker-taker (maker long) | **243** | 9.40 | 0.43 | 0.12 | 0.8 | 195M | 492k |
| BTC | long popdex / short arcus | maker-taker (maker short) | **245** | 9.40 | 0.43 | 0.05 | -5.4 | 18M | 1139k |
| BRENTOIL (RWA) | long risex / short ondo | maker-taker (maker short) | **245** | 10.00 | 0.96 | 1.16 | -14.5 | 0M | 533k |
| BTC | long hyperliquid / short popdex | maker-taker (maker long) | **246** | 9.40 | 0.43 | 0.01 | 1.3 | 195M | 3336k |
| ETH | long nado / short pacifica | maker-taker (maker short) | **248** | 10.00 | 0.07 | 0.15 | -2.0 | 83M | 305k |
| BTC | long txflow / short phoenix | maker-taker (maker short) | **249** | 10.00 | 0.04 | 0.09 | 11.5 | 12M | 25k |
| XAU (RWA) | long grvt / short ondo | maker-taker (maker long) | **249** | 9.98 | 0.05 | 0.06 | -17.8 | 3M | 1191k |
| XAU (RWA) | long aster / short ondo | maker-taker (maker long) | **250** | 10.00 | 0.05 | 0.06 | -17.5 | 5M | 468k |
| BTC | long arcus / short phoenix | maker-taker (maker short) | **251** | 10.00 | 0.02 | 0.00 | 9.7 | 12M | 1139k |
| BTC | long imperial / short edgex | maker-taker (maker short) | **251** | 10.00 | 0.15 | 0.12 | -6.0 | 17M | 259k |
| ZEC | long hyperliquid / short phoenix | maker-taker (maker short) | **252** | 10.00 | 0.14 | 0.07 | 4.4 | 1M | 65k |
| BTC | long edgex / short phoenix | maker-taker (maker short) | **254** | 10.00 | 0.15 | 0.00 | 12.3 | 12M | 2647k |
| BRENTOIL (RWA) | long txflow / short ondo | maker-taker (maker short) | **254** | 13.00 | 2.41 | 5.24 | -8.4 | 0M | 715k |
| XYZ100 (RWA) | long ondo / short paradex | maker-taker (maker short) | **263** | 10.00 | 0.63 | 0.11 | 2.6 | 55M | 0k |
| LIT | long nado / short backpack | maker-taker (maker short) | **267** | 11.00 | 1.10 | 1.42 | 10.9 | 1M | 197k |
| BTC | long backpack / short popdex | maker-taker (maker long) | **269** | 10.40 | 0.43 | 0.08 | 8.6 | 195M | 4691k |
| BTC | long popdex / short ondo | maker-taker (maker short) | **270** | 10.40 | 0.43 | 0.05 | -8.4 | 4M | 2201k |
| ETH | long nado / short ondo | maker-taker (maker short) | **272** | 11.00 | 0.07 | 0.20 | -11.0 | 1M | 1085k |
| BTC | long backpack / short phoenix | maker-taker (maker short) | **272** | 11.00 | 0.02 | 0.13 | 12.9 | 12M | 2647k |
| BTC | long nado / short edgex | maker-taker (maker long) | **273** | 11.00 | 0.15 | 0.24 | -8.7 | 136M | 4715k |
| BTC | long pacifica / short arcus | maker-taker (maker short) | **276** | 11.00 | 0.21 | 0.16 | -4.7 | 18M | 492k |
| ZEC | long hyperliquid / short pacifica | maker-taker (maker long) | **277** | 11.00 | 0.14 | 0.07 | 2.5 | 6M | 35k |
| XMR | long pacifica / short txflow | maker-taker (maker long) | **278** | 12.00 | 0.62 | 1.49 | -12.4 | 0M | 12k |
| BTC | long ondo / short phoenix | maker-taker (maker long) | **291** | 11.00 | 0.64 | 0.00 | 12.7 | 4M | 2201k |
| QQQ (RWA) | long txflow / short arcus | maker-taker (maker long) | **296** | 12.00 | 0.44 | 0.61 | -5.6 | 24M | 417k |
| ETH | long hyperliquid / short arcus | maker-taker (maker long) | **298** | 12.00 | 0.07 | 0.14 | -3.5 | 3M | 1197k |
| BTC | long pacifica / short edgex | maker-taker (maker long) | **300** | 12.00 | 0.15 | 0.16 | -7.2 | 151M | 492k |
| BTC | long txflow / short hyperliquid | maker-taker (maker short) | **300** | 12.00 | 0.04 | 0.04 | 6.0 | 2726M | 25k |
| BTC | long pacifica / short ondo | maker-taker (maker short) | **301** | 12.00 | 0.21 | 0.16 | -7.6 | 4M | 492k |
| BTC | long txflow / short edgex | maker-taker (maker long) | **302** | 12.00 | 0.15 | 0.09 | -0.7 | 151M | 25k |
| ZEC | long backpack / short pacifica | maker-taker (maker long) | **302** | 12.00 | 0.14 | 0.08 | -1.0 | 6M | 35k |
| BTC | long hyperliquid / short edgex | maker-taker (maker long) | **302** | 12.00 | 0.15 | 0.05 | -6.7 | 151M | 3336k |
| BTC | long arcus / short edgex | maker-taker (maker long) | **304** | 12.00 | 0.15 | 0.00 | -2.5 | 18M | 1139k |
| ASTER | long backpack / short hyperliquid | maker-taker (maker short) | **305** | 13.00 | 0.26 | 1.05 | 14.7 | 1M | 24k |
| QQQ (RWA) | long ondo / short arcus | maker-taker (maker long) | **319** | 13.00 | 0.44 | 0.67 | 2.1 | 1M | 1686k |
| BTC | long backpack / short arcus | maker-taker (maker long) | **322** | 13.00 | 0.02 | 0.13 | 3.2 | 18M | 1139k |
| BTC | long backpack / short edgex | maker-taker (maker long) | **326** | 13.00 | 0.15 | 0.13 | 0.6 | 151M | 4691k |
| BTC | long ondo / short edgex | maker-taker (maker long) | **329** | 13.00 | 0.15 | 0.00 | 0.4 | 4M | 2201k |
| BTC | long hyperliquid / short ondo | maker-taker (maker short) | **329** | 13.00 | 0.21 | 0.05 | -7.1 | 4M | 2201k |
| BTC | long backpack / short ondo | maker-taker (maker short) | **347** | 14.00 | 0.02 | 0.13 | 0.2 | 4M | 2201k |
| BTC | long popdex / short edgex | maker-taker (maker short) | **370** | 14.40 | 0.43 | 0.05 | -8.0 | 151M | 7868k |

## RWA / stock pairs (Robinhood-chain style)

| coin | pair | style | $ per $1M | fees bp | spread bp | funding bp | basis bp | min 24h vol | min depth |
|---|---|---|---|---|---|---|---|---|---|
| NATGAS (RWA) | long tradexyz / short paradex | maker-taker (maker short) | **-37** | 1.80 | 0.29 | 3.57 | 6.1 | 37M | 0k |
| NATGAS (RWA) | long tradexyz / short aster | maker-taker (maker short) | **-37** | 1.80 | 0.29 | 3.56 | 54.9 | 2M | 83k |
| BRENTOIL (RWA) | long txflow / short lighter | maker-taker (maker long) | **-18** | 3.00 | 1.21 | 4.91 | -3.6 | 7M | 191k |
| XAU (RWA) | long grvt / short lighter | maker-taker (maker long) | **7** | -0.02 | 0.35 | 0.04 | -11.9 | 3M | 81k |
| XAU (RWA) | long aster / short lighter | maker-taker (maker long) | **8** | 0.00 | 0.35 | 0.04 | -11.6 | 5M | 81k |
| BRENTOIL (RWA) | long aster / short lighter | maker-taker (maker long) | **8** | 0.00 | 1.21 | 0.89 | -13.3 | 2M | 191k |
| XAU (RWA) | long extended / short lighter | maker-taker (maker long) | **8** | 0.00 | 0.35 | 0.02 | 0.4 | 16M | 81k |
| XAU (RWA) | long lighter / short lighterrh | maker-taker (maker short) | **9** | 0.00 | 0.35 | 0.00 | 3.1 | 27M | 81k |
| XYZ100 (RWA) | long lighter / short paradex | maker-taker (maker short) | **9** | 0.00 | 0.38 | 0.02 | -0.2 | 77M | 0k |
| BRENTOIL (RWA) | long txflow / short tradexyz | maker-taker (maker long) | **9** | 4.80 | 0.12 | 4.55 | -5.9 | 85M | 289k |
| SPY (RWA) | long grvt / short lighter | maker-taker (maker long) | **13** | -0.02 | 0.57 | 0.04 | -18.2 | 0M | 45k |
| SPY (RWA) | long aster / short lighter | maker-taker (maker long) | **13** | 0.00 | 0.57 | 0.04 | -17.2 | 0M | 64k |
| SPY (RWA) | long lighter / short lighterrh | maker-taker (maker short) | **14** | 0.00 | 0.57 | 0.00 | 3.1 | 28M | 64k |
| QQQ (RWA) | long aster / short lighterrh | maker-taker (maker long) | **15** | 0.00 | 0.62 | 0.04 | -10.7 | 1M | 204k |
| QQQ (RWA) | long grvt / short lighterrh | maker-taker (maker long) | **15** | -0.02 | 0.62 | 0.01 | -11.8 | 0M | 204k |
| QQQ (RWA) | long lighter / short lighterrh | maker-taker (maker long) | **16** | 0.00 | 0.62 | 0.00 | 5.0 | 22M | 147k |
| SPY (RWA) | long grvt / short lighterrh | maker-taker (maker long) | **16** | -0.02 | 0.71 | 0.04 | -15.1 | 0M | 45k |
| NVDA (RWA) | long lighter / short aster | maker-taker (maker short) | **17** | 0.00 | 0.93 | 0.27 | 9.1 | 2M | 70k |
| SPY (RWA) | long aster / short lighterrh | maker-taker (maker long) | **17** | 0.00 | 0.71 | 0.04 | -14.1 | 0M | 111k |
| NATGAS (RWA) | long tradexyz / short ondo | maker-taker (maker short) | **18** | 5.80 | 0.29 | 5.39 | 70.8 | 1M | 9k |

## Taker-only (no fill risk)

| coin | pair | style | $ per $1M | fees bp | spread bp | funding bp | basis bp | min 24h vol | min depth |
|---|---|---|---|---|---|---|---|---|---|

