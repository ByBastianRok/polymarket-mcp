/**
 * Pure arbitrage math (no IO). A "set" = one share of every leg of a basket; if the legs are
 * mutually exclusive AND collectively exhaustive, a set redeems to exactly $1, so buying a set for
 * less than $1 (net of fees) is a risk-free profit. All prices are 0-1 dollars per share.
 */

export interface AskLevel {
  price: number;
  size: number;
}

/** Cost to buy one share of every leg at its best ask. */
export function basketGrossCost(asks: number[]): number {
  return asks.reduce((s, a) => s + a, 0);
}

/** Gross profit per set: 1 − Σ asks (positive = a gross arbitrage). */
export function grossEdge(asks: number[]): number {
  return 1 - basketGrossCost(asks);
}

/** Net profit per set after the per-share taker fee on each leg. */
export function netEdge(asks: number[], feePerShare: number): number {
  return 1 - basketGrossCost(asks) - asks.length * feePerShare;
}

/** Edge as a % of the capital deployed (the basket cost). */
export function edgePctOfCost(edge: number, cost: number): number {
  return cost > 0 ? (edge / cost) * 100 : 0;
}

export interface ExecutableResult {
  sets: number;
  notionalUsd: number;
  grossProfitUsd: number;
  netProfitUsd: number;
  bottleneckLeg: number; // index of the leg that ran out of depth, or -1 if the edge simply vanished
}

/**
 * Depth-walk each leg's ascending ask ladder, buying whole level-blocks of "sets" while the marginal
 * set cost (Σ current-level price + per-leg fee) stays below $1. Returns how many sets are executable,
 * the capital deployed, and gross/net profit. `maxSets` caps the walk so a deep book can't loop away.
 */
export function executableSets(legLadders: AskLevel[][], feePerShare: number, maxSets = 100000): ExecutableResult {
  const n = legLadders.length;
  const cursor = legLadders.map(() => ({ level: 0, used: 0 }));

  let sets = 0;
  let notionalUsd = 0;
  let bottleneckLeg = -1;

  while (sets < maxSets) {
    // Advance past exhausted levels; find the smallest remaining depth across legs at their current level.
    let step = Infinity;
    let bottleneck = -1;
    for (let i = 0; i < n; i++) {
      const ladder = legLadders[i]!;
      const c = cursor[i]!;
      while (c.level < ladder.length && c.used >= ladder[c.level]!.size - 1e-9) {
        c.level++;
        c.used = 0;
      }
      if (c.level >= ladder.length) {
        bottleneck = i;
        step = 0;
        break;
      }
      step = Math.min(step, ladder[c.level]!.size - c.used);
    }
    if (!Number.isFinite(step) || step <= 0) {
      bottleneckLeg = bottleneck;
      break;
    }

    // Marginal cost of one more set at the current levels; stop before buying unprofitable sets.
    let marginalPerShare = 0;
    for (let i = 0; i < n; i++) marginalPerShare += legLadders[i]![cursor[i]!.level]!.price;
    if (marginalPerShare + n * feePerShare >= 1) break;

    const take = Math.min(step, maxSets - sets);
    sets += take;
    notionalUsd += take * marginalPerShare;
    for (let i = 0; i < n; i++) cursor[i]!.used += take;
  }

  const grossProfitUsd = sets - notionalUsd; // each set redeems to $1
  const netProfitUsd = grossProfitUsd - sets * n * feePerShare;
  return {
    sets: round4(sets),
    notionalUsd: round4(notionalUsd),
    grossProfitUsd: round4(grossProfitUsd),
    netProfitUsd: round4(netProfitUsd),
    bottleneckLeg,
  };
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
