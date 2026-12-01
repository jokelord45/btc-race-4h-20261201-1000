# Strategy

## The market

cbBTC/USDC on 1-minute bars, dev window 1,440 bars (24h). Measured on the
kit's dev data:

- 1-minute log-return SD ~7.5 bps; median |return| 0 bps; many bars flat.
- Net drift over the dev window +290 bps, but the six 4-hour blocks range
  from −24 bps to +174 bps, with 148–229 bps of high–low range each. The
  race window (4h) is a fresh draw from that regime mix.
- Round-trip cost at the 100 USDC minimum size is ~15 bps: 4 bps fee +
  2 bps slippage each way, ~1.5 bps price impact a leg (pool depth
  ~720k–1,000k USDC). At full 1,000 USDC size the round trip is ~26 bps.

## What does not work

- **A grid anchored to the last fill price** (the usual design): measured
  on this dev window it makes 0–3 trades in some 4-hour blocks. After it
  sells out in a steady climb (+174 bps block) the price never dips back
  to the sold level, so the bot sits in cash and misses the drift; after
  it fills up in a grind down, the position cap blocks every further dip
  buy while the sell trigger waits for a rip that never comes. It can
  still pass the dev gate on total PnL (+19 USDC) while failing the race
  guardrail (≥20 trades) in exactly the blocks the race may draw.
- **Trend systems (EMA cross, momentum, RSI/Bollinger, ADX):** graded
  −41 to −91 USDC on the previous race's dev window. Lagging entries buy
  tops and sell bottoms, and whipsaw plus fees dominate.
- **Tight grids (2–3 bps steps) and re-anchoring the reference every
  15–30 idle bars:** both trade constantly (300+ trades) but every round
  trip pays ~15 bps against a 10–14 bps gross move, so they bleed
  −8 to −18 USDC on dev.
- **Buy-and-hold:** makes about +29 USDC on this dev window's +290 bps
  drift, but with 1 trade it fails the race guardrail.

## What this bot does

A dip scalper whose **buy side is anchored to the market, not to its own
fills**:

- buy 100 USDC when the close is ≥4 bps below the highest close of the
  last 20 bars (a decreasing queue keeps the trailing high in O(1));
- sell 100 USDC worth when the close is ≥6 bps above the last fill price;
- position capped at 950 USDC of value; long only; at most one order
  per bar; max slippage 100 bps.

The trailing high walks with the market, so dips keep appearing in
climbs, chop and falls alike, and every buy refreshes the sell
reference. The 4/6 bps steps are tighter than the ~15 bps round-trip
cost on the spread alone; the profit comes from the drift the bot stays
invested in plus the overshoot of fills past the triggers — the same
economics as a wide grid, but without the stall.

## The pace keeper (trade-count guardrail)

The race needs ≥20 filled trades in 240 bars. The bot tracks its filled
trades (from the harness's fill reports) against a pace of 22 fills per
240 bars; while more than 2 fills behind that pace it tightens both steps
to 2 bps, trading the small wiggles at a small expected loss just to keep
the count up. The pace is capped at 22, so on the 1,440-bar dev window
the keeper stays quiet once the bot is ahead of it.

## Local grade (official kit grader, `grade-local --driver process`)

| | dev window (1,440 bars) |
|---|---|
| Net PnL | **+15.02 USDC** |
| Net PnL at 2x fees | +11.47 USDC |
| Fees paid | 3.53 USDC |
| Trades | 80 (0 rejected) |
| Max drawdown | 2.98% (limit 25%) |
| Constraints | compliant (trades_ok, drawdown_ok) |
| Determinism | L1 reproduced (two executions byte-for-byte) |

Simulated fresh 240-bar races (each dev 4-hour block run as its own race
from 1,000 USDC cash, exact fill model calibrated to the official grader
to within $0.01 on dev):

| block | drift | PnL | trades |
|---|---|---|---|
| 0 | −18 bps | −10.0 USDC | 24 |
| 1 | −24 bps | −4.0 USDC | 21 |
| 2 | +28 bps | +1.9 USDC | 30 |
| 3 | +71 bps | +1.1 USDC | 39 |
| 4 | +174 bps | +3.9 USDC | 49 |
| 5 | +87 bps | +4.4 USDC | 45 |

Every block clears the 20-trade guardrail (worst 21), including the
falling blocks where a last-fill grid makes 0–3 trades, and the rising
blocks where it makes 1–3. Neighbouring parameters (buy 4–5, sell 6–8)
give dev +14.9 to +16.1 USDC with worst-block trades 18–21, so the
chosen point is not a knife-edge; sell 6 was picked over sell 8 for the
extra trade-count margin in the worst block.

## Risks

- A falling race window costs about −10 USDC: the bot accumulates a long
  position into the fall and the drift works against it. Accepted: the
  drawdown stays ~3% and prizes go to the fifty highest net PnLs even
  when some are below zero.
- A quieter-than-dev race window would lean harder on the pace keeper,
  paying a little spread to hold the trade count. That is priced into
  the design.
