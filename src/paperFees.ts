/**
 * Paper-trading fee model + pure sizing/scoring math (no IO, no network — unit-testable).
 *
 * Since 2026-03-30 Polymarket charges TAKERS a per-share fee (makers pay $0). A share pays $1 at
 * resolution and costs its price now, so the fee is naturally expressed as dollars-per-share. We
 * model paper bets as taker buys (crossing to the ask), so we charge the taker fee on entry (and on
 * a manual exit). This is the honesty that stops the simulator from lying about costs.
 */

/** Taker fee in dollars per share, by rough category (a share redeems to $1). */
const FEE_PER_SHARE: Record<string, number> = {
  crypto: 0.0175,
  sports: 0.0125,
  politics: 0.0125,
  macro: 0.0125,
  geopolitics: 0,
  other: 0.0125,
};

export const FEE_CATEGORIES = Object.keys(FEE_PER_SHARE);

export function feePerShare(category: string | undefined): number {
  return FEE_PER_SHARE[(category ?? "other").toLowerCase()] ?? FEE_PER_SHARE.other!;
}

/** Effective cost per share when BUYING at the ask, including the taker fee. */
export function effectiveEntryPrice(ask: number, category?: string): number {
  return ask + feePerShare(category);
}

/** Net proceeds per share when SELLING at the bid, after the taker fee (never below 0). */
export function effectiveExitPrice(bid: number, category?: string): number {
  return Math.max(0, bid - feePerShare(category));
}

/** Shares bought for a USDC stake at a given effective per-share cost. */
export function sharesFor(sizeUsdc: number, effectiveEntry: number): number {
  if (effectiveEntry <= 0) return 0;
  return sizeUsdc / effectiveEntry;
}

/**
 * Full-Kelly fraction of bankroll for a 0-1 contract bought at price `c` given probability estimate
 * `p`: f* = (p − c) / (1 − c). Returns 0 when there is no edge (p ≤ c) or c is degenerate.
 * Practitioners then take ¼–½ of this.
 */
export function fullKelly(p: number, c: number): number {
  if (c >= 1 || c <= 0) return 0;
  const f = (p - c) / (1 - c);
  return f > 0 ? f : 0;
}

/** Brier contribution for one resolved forecast: (forecast − outcome)², outcome ∈ {0,1}. */
export function brier(forecast: number, outcome: 0 | 1): number {
  return (forecast - outcome) ** 2;
}
