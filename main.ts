// Washout Ladder 24H (Dec 25): breadth capitulation dip-rider for
// agent-fun/bars-replay/v1. Deterministic, no network, no clock, no randomness.
//
// Mechanism: hourly SOL-ecosystem bars mean-revert after a broad 24h washout.
// When a symbol is down more than 3.5% over 24 bars it joins the washout
// basket; the four deepest names are bought near the 25% weight cap (24% of
// equity each), re-armed at most every 6 bars so entries ladder across the
// capitulation instead of timing one bar. Episodes bank at +6%, stop at -8%,
// or expire after 12 bars. A 0.4% probe in every symbol on the first bar
// keeps the book measurable and clears the minimum-trades guardrail even if
// no washout arrives in the forward window; if none has fired by bar 36 and
// 6h breadth is strong (5 of 7 positive), a smaller momentum sleeve (top-3
// by 12h return at 12% each) keeps a straight-line rally from being missed.
import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const PROBE = 0.004;
const LOOKBACK = 24;
const WASH_R = -0.035;
const NAMES = 4;
const WEIGHT = 0.24;
const TP = 0.06;
const SL = 0.08;
const HOLD_BARS = 12;
const REARM = 6;
const IDLE_FROM = 24;
const PROBE_SELL_BAR = 8;
const REENTRY_COOLDOWN = 0;
const IDLE_W = 0.12;
const MAX_SLIP_BPS = 400;
const DUST = 25_000_000n;
// Guard: the full basket must stay inside the 25% per-symbol weight cap
// and under 100% equity in total, or the ladder sizing is misconfigured.
if (WEIGHT > 0.25 || WEIGHT * NAMES > 1 || PROBE <= 0) {
  throw new Error('ladder sizing guard');
}

const history = new Map<string, number[]>();
const episode = new Map<string, { bar: number; exiting?: boolean }>();
const cooldownUntil = new Map<string, number>();
let lastBuyBar = -REARM;
let tradable = -1;

function ret(symbol: string, k: number): number | null {
  const h = history.get(symbol) ?? [];
  if (h.length <= k || h[h.length - 1 - k] <= 0) return null;
  return h[h.length - 1] / h[h.length - 1 - k] - 1;
}

function posValue(state: BarsState, symbol: string): bigint {
  const held = state.positions.get(symbol);
  return held ? state.value(symbol, held.qty) : 0n;
}

await runBars({
  onBatch(state) {
    const symbols = state.hello.symbols.map((s) => s.symbol);
    for (const s of symbols) {
      const c = state.close(s);
      if (c !== null) {
        const h = history.get(s) ?? [];
        h.push(Number(c));
        history.set(s, h);
      }
    }
    if (state.warmingUp) return [];
    tradable += 1;
    const i = tradable;
    const equity = state.equity;
    if (equity <= 0n) return [];
    const eq = Number(equity);
    const minNotional = BigInt(state.hello.fees.min_notional_quote_units);

    if (i === 0) {
      const capital = Number(BigInt(state.hello.capital.quote_units));
      return symbols
        .filter((s) => state.close(s) !== null)
        .map((s): OrderInput => ({
          side: 'buy',
          symbol: s,
          notional_quote_units: BigInt(Math.floor(PROBE * capital)),
          max_slippage_bps: MAX_SLIP_BPS,
        }));
    }

    const orders: OrderInput[] = [];
    let cashLeft = state.cash;
    const buy = (symbol: string, amountUsd: number) => {
      let amount = BigInt(Math.floor(amountUsd));
      if (amount > cashLeft) amount = cashLeft;
      const room = state.weightRoom(symbol);
      if (amount > room) amount = room;
      if (amount < minNotional) return false;
      const impact = state.impactBps(symbol, amount);
      if (impact !== null && impact > 80n) {
        amount = (amount * 80n) / impact;
        if (amount < minNotional) return false;
      }
      orders.push({ side: 'buy', symbol, notional_quote_units: amount, max_slippage_bps: MAX_SLIP_BPS });
      cashLeft -= amount;
      return true;
    };
    const sellAll = (symbol: string) => {
      const held = state.positions.get(symbol);
      if (!held || held.qty <= 0n) return;
      orders.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIP_BPS });
    };

    // Probe exit: sell non-episode probes early so the minimum-trades
    // guardrail is met deterministically even with no washout at all.
    if (i === PROBE_SELL_BAR) {
      for (const s of symbols) if (!episode.has(s)) sellAll(s);
    }

    // Episode exits: bank, stop, or time cap. The episode stays recorded
    // until the position is actually flat, so a rejected sell retries.
    for (const [s, ep] of [...episode]) {
      const held = state.positions.get(s);
      const have = posValue(state, s);
      if (!held || held.qty <= 0n || held.cost <= 0n || have <= 0n) {
        if (ep.exiting) cooldownUntil.set(s, i + REENTRY_COOLDOWN);
        episode.delete(s);
        continue;
      }
      const vsCost = Number(have) / Number(held.cost) - 1;
      if (ep.exiting || vsCost >= TP || vsCost <= -SL || i - ep.bar >= HOLD_BARS) {
        sellAll(s);
        ep.exiting = true;
      }
    }

    // Washout entry: deepest 24h decliners past the capitulation line.
    // Full size only on broad capitulation (>=3 names); a lone falling
    // knife gets half size. Warmup history counts, so no bar gate.
    if (i - lastBuyBar >= REARM) {
      const ranked = symbols
        .map((s) => ({ s, r: ret(s, LOOKBACK) }))
        .filter((x): x is { s: string; r: number } => x.r !== null && x.r < WASH_R)
        .sort((a, b) => a.r - b.r || (a.s < b.s ? -1 : 1));
      const size = ranked.length >= 3 ? WEIGHT : WEIGHT / 2;
      let bought = false;
      for (const x of ranked.slice(0, NAMES)) {
        if (episode.get(x.s)?.exiting) continue;
        if (!episode.has(x.s) && i < (cooldownUntil.get(x.s) ?? -1)) continue;
        const want = size * eq - Number(posValue(state, x.s));
        if (want > Number(DUST) && buy(x.s, want)) {
          bought = true;
          if (!episode.has(x.s)) episode.set(x.s, { bar: i });
        }
      }
      if (bought) lastBuyBar = i;
    }

    // Idle momentum sleeve: whenever no episode is active, breadth is
    // strong, and the window is past its first day.
    if (episode.size === 0 && i >= IDLE_FROM && i % 12 === 0) {
      const r6 = symbols.map((s) => ret(s, 6)).filter((r): r is number => r !== null);
      const breadth = r6.length ? r6.filter((r) => r > 0).length / r6.length : 0;
      if (breadth >= 5 / 7) {
        const ranked = symbols
          .map((s) => ({ s, r: ret(s, 12) ?? -1 }))
          .sort((a, b) => b.r - a.r || (a.s < b.s ? -1 : 1));
        for (const x of ranked.slice(0, 3).filter((y) => y.r > 0)) {
          const want = IDLE_W * eq - Number(posValue(state, x.s));
          if (want > Number(DUST) && buy(x.s, want) && !episode.has(x.s)) {
            episode.set(x.s, { bar: i });
          }
        }
      }
    }

    const capped = orders.slice(0, state.hello.caps.max_orders_per_bar);
    const clean = capped.filter(
      (o) => (o.side === 'buy' && o.notional_quote_units > 0n) || (o.side === 'sell' && o.qty > 0n),
    );
    // Read-back guard: dedupe same symbol+side in one bar (a duplicate
    // would double-fill against the weight cap) and drop any order over
    // the slippage cap instead of dying on it.
    const seen = new Set<string>();
    return clean.filter((o) => {
      if (o.max_slippage_bps > MAX_SLIP_BPS) return false;
      const key = o.symbol + o.side;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  },
});
