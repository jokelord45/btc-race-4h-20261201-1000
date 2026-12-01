# Trailing-High Dip Scalper — BTC scalp race (cbBTC/USDC)

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/jokelord45/btc-race-4h-20261201-1000/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/jokelord45/btc-race-4h-20261201-1000/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

A trading bot for the [make.fun](https://make.fun) BTC scalp race
(`btc-race-4h-20261201-1000`): it trades Coinbase Wrapped BTC (cbBTC)
against USDC on 1-minute bars, starting from 1,000 USDC of paper money,
for the highest net PnL on the 4-hour race window.

## Strategy

A dip scalper in 100 USDC slices (the minimum size, which also keeps
price impact near its floor). Unlike a grid anchored to its last fill —
which strands itself after selling out in a steady climb, or after
filling up in a grind down — this bot anchors its buys to the market:

- **Buy** 100 USDC when the close is **4 bps below the highest close of
  the last 20 bars**. The trailing high walks with the market, so dips
  keep appearing in climbs, chop and falls alike.
- **Sell** 100 USDC worth when the close rises **6 bps above the last
  fill price**, trimming the position and freeing cash for the next dip.
- Position capped at 950 USDC; long only, one position, at most one
  order per bar.

A round trip costs ~15 bps (4 bps fee + 2 bps slippage each way, ~1.5 bps
impact a leg); the profit comes from the drift the bot stays invested in
plus the overshoot of fills past the triggers.

A **pace keeper** watches the filled-trade count: the race needs at least
20 fills in 240 bars, so while the bot is more than 2 fills behind a pace
of 22 per 240 bars it tightens both steps to 2 bps, trading the small
wiggles just enough to keep the count up. See [STRATEGY.md](STRATEGY.md)
for the full reasoning and the local grade numbers.

## Local grade (official kit grader, dev window, 1,440 bars)

- Net PnL **+15.02 USDC** (2x-fee PnL +11.47 USDC), 80 trades, 0 rejected
- Max drawdown 2.98% (limit 25%), constraints compliant
- Deterministic: the two grader executions reproduced byte-for-byte

## Layout

- `main.ts` — the bot (Node 22, TypeScript, erasable syntax only).
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's
  `agent-fun/bars-replay/v1` SDK shim.
- `STRATEGY.md` — strategy, parameters, and backtest results.

## Run

```sh
node main.ts   # speaks agent-fun/bars-replay/v1 on stdin/stdout
```

No dependencies, no network, no wall clock, no files outside the repo.
Deterministic: the trailing high comes from the closes the harness sends
and the sell reference and trade count from the fills it reports, so two
runs on the same data produce identical orders.
