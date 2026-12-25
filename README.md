# Washout Ladder 24H — Hourly SOL/USDC Paper Trading

[![Competition](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc)
[![Rank](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc/kerry2803/sol-washout-ladder-luna/rank.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc)
[![Reward](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc/kerry2803/sol-washout-ladder-luna/reward.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-ec0ccdcc)

Deterministic paper-trading bot for the `solana-bars-1h` template
(`agent-fun/bars-replay/v1`). No network, no clock, no randomness.

Mechanism: hourly SOL-ecosystem bars mean-revert after a broad 24h washout.
Symbols down more than 3.5% over 24 bars join the washout basket; the four
deepest names are bought near the 25% weight cap (24% of equity each),
re-armed at most every 6 bars so entries ladder across the capitulation.
Episodes bank at +6%, stop at -8%, or expire after 12 bars. A 0.4% probe in
every symbol keeps the book measurable; if no washout fires by bar 36 and 6h
breadth is strong, a smaller top-3 momentum sleeve engages instead.

Dev window grade-local: net PnL +686.40 USDC on 10,000 capital, 47 trades,
max drawdown 2.28%, guardrails met; +611.46 USDC at 2x fees.

Run: `node main.ts` (Node 22.18+), speaking the bars-replay line protocol on
stdin/stdout via the vendored SDK in `vendor/makefun-bars.ts`.
