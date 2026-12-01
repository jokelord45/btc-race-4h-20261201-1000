// Trailing-high dip scalper for the BTC scalp race (cbBTC/USDC, 1-minute bars).
//
// The 1-minute price is a slow noisy walk (1-min return SD ~7.5 bps) and a
// full-size round trip costs ~26 bps, ~15 bps at the 100 USDC minimum size
// (4 bps fee + 2 bps slippage each way, ~1.5 bps of price impact a leg).
// A grid anchored to its last fill price strands itself: after it sells out
// in a steady climb the price never dips back to the sold level, so the bot
// sits in cash and misses both the drift and the 20-trade guardrail; after
// it fills up in a grind down, the position cap blocks every further dip buy
// while the sell trigger waits for a rip that never comes. Both stalls were
// measured on this kit's dev window (a last-fill grid makes 0-3 trades in
// some 4-hour blocks).
//
// This bot anchors its BUY side to the market instead of to its own fills:
// it buys 100 USDC whenever the close is at least 4 bps below the highest
// close of the last 20 bars. The trailing high walks with the market, so
// dips keep appearing in climbs, chop and falls alike, and every buy
// refreshes the sell reference. It sells one 100 USDC slice whenever the
// close is at least 6 bps above the last fill price, so a rip trims the
// position and frees cash for the next dip. The position is capped at 950
// USDC of value; the bot is long only, never uses leverage, never shorts,
// and sends at most one order per bar.
//
// The race also needs at least 20 filled trades in 240 bars, and a quiet
// falling window can starve even a walking grid once the position is full.
// A pace keeper watches the filled-trade count against 22 fills per 240
// bars: while the bot is more than 2 fills behind that pace it tightens
// both steps to 2 bps, trading the small wiggles at a small expected loss
// just to keep the count up. The pace is capped at 22, so on the 1,440-bar
// dev window the keeper stays quiet once the bot is ahead of it.
//
// Everything is deterministic: no randomness, no wall clock, no environment
// reads. The trailing high is computed from the closes the harness sends,
// the sell reference is the fill price the harness reports, and the trade
// count is the fills the harness reports, so two runs on the same data
// produce the same orders byte for byte.

import { runBars, type BarsState, type Batch, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
/** 100 USDC, the minimum buy notional, in micro-USDC (quote units). */
const SLICE_USDC = 100_000_000n;
/** Never let the position grow past this value (micro-USDC) at the close. */
const POSITION_CAP = 950_000_000n;
/** Closes kept for the trailing high. */
const TRAIL_BARS = 20;
/** Grid steps in basis points: buy dips vs the trailing high / sell rips vs the last fill. */
const BUY_BPS = 4;
const SELL_BPS = 6;
/** Tightened steps while the bot is behind its trade pace. */
const MICRO_BPS = 2;
/** The race wants 20 fills per 240 bars; aim a little above it. */
const PACE_TRADES = 22;
const PACE_BARS = 240;
/** How many fills behind the pace the bot tolerates before tightening. */
const PACE_SLACK = 2;
/** 1% past the close: a fill past it is refused rather than chased. */
const MAX_SLIPPAGE_BPS = 100;

const BPS_DEN = 10_000n;

/** The quantity of the symbol worth `target` quote units at `price`.
 * Rounded UP: a sell sized from this must clear the minimum notional at
 * the decision close, and truncating down can leave it a micro-unit short
 * of that floor and rejected. */
function qtyFor(state: BarsState, price: bigint, target: bigint): bigint {
  const s = state.symbols.get(SYMBOL)!;
  const quoteScale = BigInt(state.hello.capital.quote_scale);
  const num = target * 10n ** BigInt(s.qty_scale + s.price_scale);
  const den = price * 10n ** quoteScale;
  return (num + den - 1n) / den;
}

/** True when `close` is at least `bps` below `ref` (integer math, exact). */
function belowBy(close: bigint, ref: bigint, bps: number): boolean {
  return close * BPS_DEN <= ref * (BPS_DEN - BigInt(bps));
}

/** True when `close` is at least `bps` above `ref` (integer math, exact). */
function aboveBy(close: bigint, ref: bigint, bps: number): boolean {
  return close * BPS_DEN >= ref * (BPS_DEN + BigInt(bps));
}

/** Highest close of the last TRAIL_BARS bars (the current close included).
 * Kept as a decreasing queue of [bar index, close], so the head is always
 * the window maximum and old bars drop off in O(1) amortised time. */
const trailQueue: Array<{ bar: number; close: bigint }> = [];
function trailHigh(now: number, close: bigint): bigint {
  while (trailQueue.length > 0 && trailQueue[trailQueue.length - 1].close <= close) {
    trailQueue.pop();
  }
  trailQueue.push({ bar: now, close });
  while (trailQueue.length > 0 && trailQueue[0].bar <= now - TRAIL_BARS) {
    trailQueue.shift();
  }
  return trailQueue[0].close;
}

let lastFill: bigint | null = null;
let filledTrades = 0;
let barsSeen = 0;

await runBars({
  onBatch(state, batch: Batch) {
    barsSeen++;
    // Fold in the fills of the previous batch's orders: the sell reference
    // is the last fill price, and the trade count is the fills, both as
    // the harness reports them.
    for (const fill of batch.fills) {
      if (fill.symbol !== SYMBOL || fill.status !== 'filled') continue;
      filledTrades++;
      if (fill.price !== undefined && fill.price !== null) lastFill = BigInt(fill.price);
    }
    if (state.warmingUp) return [];

    const close = state.close(SYMBOL);
    if (close === null) return [];
    // The trailing high walks with the market: a dip against it is a buy
    // signal in a climb, in chop and in a fall alike, where a last-fill
    // anchor would go stale and strand the bot.
    const high = trailHigh(barsSeen, close);

    const held = state.positions.get(SYMBOL);
    const heldQty = held?.qty ?? 0n;
    const heldValue = state.value(SYMBOL, heldQty, close);

    // Pace keeper: 22 fills per 240 bars, capped, with a 2-fill slack.
    const pace = (Math.min(barsSeen, PACE_BARS) * PACE_TRADES) / PACE_BARS;
    const behind = pace - filledTrades > PACE_SLACK;
    const buyBps = behind ? MICRO_BPS : BUY_BPS;
    const sellBps = behind ? MICRO_BPS : SELL_BPS;

    const orders: (BuyInput | SellInput)[] = [];

    // First bar with history behind it: open the position with the minimum size.
    if (lastFill === null) {
      if (barsSeen >= 2 && state.cash >= SLICE_USDC) {
        orders.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: SLICE_USDC, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
      return orders;
    }

    if (belowBy(close, high, buyBps) && heldValue < POSITION_CAP && state.cash >= SLICE_USDC) {
      orders.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: SLICE_USDC, max_slippage_bps: MAX_SLIPPAGE_BPS });
    } else if (aboveBy(close, lastFill, sellBps) && heldQty > 0n) {
      const slice = qtyFor(state, close, SLICE_USDC);
      // Sell one 100 USDC slice; when the whole position is about one
      // slice, empty it instead (an emptying sell may be below the minimum).
      const sellQty = heldQty <= slice ? heldQty : slice;
      if (sellQty > 0n) {
        orders.push({ side: 'sell', symbol: SYMBOL, qty: sellQty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
    }
    return orders;
  },
});
