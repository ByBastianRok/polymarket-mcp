/**
 * Zod schemas — tool inputs (validated at the boundary) and outputs (advertised
 * via `outputSchema` so clients get typed `structuredContent`).
 *
 * Input schemas are exposed as ZodRawShape objects because that is what the MCP
 * SDK's `registerTool` expects for `inputSchema` / `outputSchema`.
 */

import { z } from "zod";

export enum ResponseFormat {
  MARKDOWN = "markdown",
  JSON = "json",
}

const responseFormat = z
  .nativeEnum(ResponseFormat)
  .default(ResponseFormat.MARKDOWN)
  .describe("Output format: 'markdown' (concise, human-readable; default) or 'json' (full structured data).");

/** Shared fields for the CLOB tools: pick an outcome by token id OR slug+outcome. */
const tokenSelector = {
  token_id: z
    .string()
    .min(1)
    .optional()
    .describe("CLOB token id (the ~77-digit id for ONE outcome). Preferred when you already have it."),
  slug: z
    .string()
    .min(1)
    .optional()
    .describe("Market slug — alternative to token_id. Combine with 'outcome'."),
  outcome: z
    .string()
    .min(1)
    .optional()
    .describe("Outcome name to select when using 'slug' (e.g. 'Yes' or 'No'). Defaults to the first outcome."),
};

// ---------------------------------------------------------------------------
// Input shapes
// ---------------------------------------------------------------------------

export const searchMarketsInput = {
  query: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe("Keyword(s) to search, e.g. 'bitcoin' or 'election'. If omitted, returns the top markets by volume."),
  limit: z.number().int().min(1).max(50).default(10).describe("Max markets to return (1-50, default 10)."),
  active_only: z
    .boolean()
    .default(true)
    .describe("Only include markets that are open / not yet resolved (default true)."),
  response_format: responseFormat,
};

export const getMarketInput = {
  slug: z
    .string()
    .min(1)
    .describe("The market slug, e.g. 'will-argentina-win-the-2026-fifa-world-cup-245'. Get it from polymarket_search_markets."),
  response_format: responseFormat,
};

export const orderbookInput = {
  ...tokenSelector,
  depth: z.number().int().min(1).max(50).default(10).describe("How many price levels per side to include (1-50, default 10)."),
  response_format: responseFormat,
};

export const priceHistoryInput = {
  ...tokenSelector,
  interval: z
    .enum(["1h", "6h", "1d", "1w", "1m", "max"])
    .default("1w")
    .describe("Look-back window: 1h, 6h, 1d, 1w, 1m or max (default 1w)."),
  fidelity: z
    .number()
    .int()
    .min(1)
    .max(1440)
    .optional()
    .describe("Resolution in minutes between points (optional; the API picks a sensible default)."),
  max_points: z
    .number()
    .int()
    .min(10)
    .max(1000)
    .default(150)
    .describe("Downsample the series to at most this many points (default 150)."),
  response_format: responseFormat,
};

export const positionsInput = {
  wallet: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/, "Must be a 0x… 40-hex-char wallet address.")
    .describe("Public wallet address (0x…, 42 chars). This is the on-chain proxy wallet, not a username."),
  limit: z.number().int().min(1).max(100).default(25).describe("Max positions to return (1-100, default 25)."),
  min_value: z
    .number()
    .min(0)
    .default(1)
    .describe("Hide positions whose current value is below this USD amount (default $1, filters dust)."),
  redeemable_only: z
    .boolean()
    .default(false)
    .describe("Only show resolved positions that can be redeemed (default false)."),
  response_format: responseFormat,
};

export const holdersInput = {
  condition_id: z
    .string()
    .min(1)
    .optional()
    .describe("Market conditionId (0x…). Provide this OR 'slug'."),
  slug: z.string().min(1).optional().describe("Market slug. Provide this OR 'condition_id'."),
  limit: z.number().int().min(1).max(20).default(5).describe("Top holders per outcome (1-20, default 5)."),
  response_format: responseFormat,
};

export const quoteInput = {
  ...tokenSelector,
  response_format: responseFormat,
};

export const eventsInput = {
  slug: z
    .string()
    .min(1)
    .optional()
    .describe("Event slug for a single event with all its markets. If omitted, returns top events by 24h volume."),
  limit: z.number().int().min(1).max(20).default(5).describe("Max events when listing (1-20, default 5)."),
  active_only: z.boolean().default(true).describe("Only open / unresolved events (default true)."),
  response_format: responseFormat,
};

export const tradesInput = {
  market: z
    .string()
    .min(1)
    .optional()
    .describe("Market conditionId (0x…) for that market's recent trade tape. Provide this OR wallet."),
  wallet: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/, "Must be a 0x… 40-hex-char wallet address.")
    .optional()
    .describe("Wallet address for that wallet's trade history. Provide this OR market."),
  taker_only: z.boolean().default(true).describe("Only taker trades (default true); false adds maker fills for the full tape."),
  limit: z.number().int().min(1).max(100).default(20).describe("Max trades to return (1-100, default 20)."),
  response_format: responseFormat,
};

export const activityInput = {
  wallet: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/, "Must be a 0x… 40-hex-char wallet address.")
    .describe("Public wallet address (0x…, 42 chars)."),
  type: z
    .array(
      z.enum([
        "TRADE",
        "SPLIT",
        "MERGE",
        "REDEEM",
        "CONVERSION",
        "REWARD",
        "MAKER_REBATE",
        "TAKER_REBATE",
        "REFERRAL_REWARD",
        "YIELD",
        "DEPOSIT",
        "WITHDRAWAL",
      ]),
    )
    .optional()
    .describe("Filter to these activity types (default: all)."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(500)
    .default(50)
    .describe("Max activity entries to request (1-500, default 50). At most 200 are returned; past that the response is capped and flagged with `truncated`."),
  response_format: responseFormat,
};

export const openInterestInput = {
  condition_ids: z
    .array(z.string().min(1))
    .min(1)
    .optional()
    .describe("One or more market conditionIds (0x…). Provide this OR slug."),
  slug: z.string().min(1).optional().describe("Market slug (resolved to its conditionId). Provide this OR condition_ids."),
  response_format: responseFormat,
};

export const closedPositionsInput = {
  wallet: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/, "Must be a 0x… 40-hex-char wallet address.")
    .describe("Public wallet address (0x…, 42 chars)."),
  limit: z.number().int().min(1).max(100).default(25).describe("Max closed positions (1-100, default 25)."),
  response_format: responseFormat,
};

export const leaderboardInput = {
  order_by: z.enum(["PNL", "VOL"]).default("PNL").describe("Rank by profit ('PNL') or volume ('VOL'). Default 'PNL'."),
  time_period: z.enum(["DAY", "WEEK", "MONTH", "ALL"]).default("MONTH").describe("Window: DAY, WEEK, MONTH or ALL (default MONTH)."),
  category: z
    .string()
    .min(1)
    .optional()
    .describe("Optional category, e.g. OVERALL, POLITICS, SPORTS, CRYPTO, CULTURE, ECONOMICS, TECH, FINANCE."),
  limit: z.number().int().min(1).max(50).default(10).describe("Top N traders (1-50, default 10)."),
  response_format: responseFormat,
};

// ---------------------------------------------------------------------------
// Output shapes
// ---------------------------------------------------------------------------

export const zOutcome = z.object({
  outcome: z.string(),
  tokenId: z.string().nullable(),
  price: z.number().nullable(),
  impliedProbabilityPct: z.number().nullable(),
});

export const zMarket = z.object({
  slug: z.string(),
  question: z.string(),
  conditionId: z.string(),
  outcomes: z.array(zOutcome),
  volume: z.number().nullable(),
  liquidity: z.number().nullable(),
  volume24hr: z.number().nullable(),
  endDate: z.string().nullable(),
  active: z.boolean(),
  closed: z.boolean(),
  acceptingOrders: z.boolean(),
  eventSlug: z.string().nullable(),
});

const zMarketDetail = zMarket.extend({
  startDate: z.string().nullable(),
  negRisk: z.boolean(),
  enableOrderBook: z.boolean(),
  description: z.string().nullable(),
});

export const searchMarketsOutput = {
  count: z.number(),
  query: z.string().nullable(),
  markets: z.array(zMarket),
};

export const getMarketOutput = {
  market: zMarketDetail,
};

const zLevel = z.object({ price: z.number(), size: z.number() });

export const orderbookOutput = {
  tokenId: z.string(),
  outcome: z.string().nullable(),
  slug: z.string().nullable(),
  question: z.string().nullable(),
  bestBid: z.number().nullable(),
  bestAsk: z.number().nullable(),
  mid: z.number().nullable(),
  spread: z.number().nullable(),
  impliedProbabilityPct: z.number().nullable(),
  spreadPct: z.number().nullable(),
  totalBidSize: z.number(),
  totalAskSize: z.number(),
  bids: z.array(zLevel),
  asks: z.array(zLevel),
  timestamp: z.number().nullable(),
};

export const priceHistoryOutput = {
  tokenId: z.string(),
  outcome: z.string().nullable(),
  interval: z.string(),
  count: z.number(),
  summary: z.object({
    first: z.number().nullable(),
    last: z.number().nullable(),
    min: z.number().nullable(),
    max: z.number().nullable(),
    changeAbs: z.number().nullable(),
    changePct: z.number().nullable(),
    from: z.string().nullable(),
    to: z.string().nullable(),
  }),
  points: z.array(z.object({ t: z.number(), iso: z.string(), p: z.number() })),
  truncated: z.boolean(),
};

export const positionsOutput = {
  wallet: z.string(),
  portfolioValue: z.number().nullable(),
  openPositions: z.number(),
  totalCurrentValue: z.number(),
  totalCashPnl: z.number(),
  positions: z.array(
    z.object({
      title: z.string(),
      slug: z.string(),
      outcome: z.string(),
      conditionId: z.string(),
      tokenId: z.string(),
      size: z.number().nullable(),
      avgPrice: z.number().nullable(),
      curPrice: z.number().nullable(),
      initialValue: z.number().nullable(),
      currentValue: z.number().nullable(),
      cashPnl: z.number().nullable(),
      percentPnl: z.number().nullable(),
      realizedPnl: z.number().nullable(),
      redeemable: z.boolean(),
      endDate: z.string().nullable(),
    }),
  ),
};

export const holdersOutput = {
  conditionId: z.string(),
  slug: z.string().nullable(),
  question: z.string().nullable(),
  outcomes: z.array(
    z.object({
      outcome: z.string(),
      tokenId: z.string(),
      holders: z.array(
        z.object({
          rank: z.number(),
          name: z.string(),
          wallet: z.string(),
          amountShares: z.number(),
        }),
      ),
    }),
  ),
};

export const quoteOutput = {
  tokenId: z.string(),
  outcome: z.string().nullable(),
  slug: z.string().nullable(),
  question: z.string().nullable(),
  midpoint: z.number().nullable(),
  buyPrice: z.number().nullable(),
  sellPrice: z.number().nullable(),
  spread: z.number().nullable(),
  spreadPct: z.number().nullable(),
  impliedProbabilityPct: z.number().nullable(),
  lastTradePrice: z.number().nullable(),
  lastTradeSide: z.string().nullable(),
};

const zEventMarket = z.object({
  question: z.string(),
  slug: z.string(),
  conditionId: z.string(),
  outcomes: z.array(zOutcome),
  volume: z.number().nullable(),
  closed: z.boolean(),
});

export const eventsOutput = {
  count: z.number(),
  events: z.array(
    z.object({
      slug: z.string(),
      title: z.string(),
      startDate: z.string().nullable(),
      endDate: z.string().nullable(),
      active: z.boolean(),
      closed: z.boolean(),
      volume: z.number().nullable(),
      liquidity: z.number().nullable(),
      volume24hr: z.number().nullable(),
      negRisk: z.boolean(),
      marketCount: z.number(),
      markets: z.array(zEventMarket),
    }),
  ),
};

export const tradesOutput = {
  market: z.string().nullable(),
  user: z.string().nullable(),
  count: z.number(),
  trades: z.array(
    z.object({
      wallet: z.string(),
      name: z.string().nullable(),
      side: z.string(),
      outcome: z.string(),
      price: z.number().nullable(),
      size: z.number().nullable(),
      usdcSize: z.number().nullable(),
      timestamp: z.number().nullable(),
      iso: z.string().nullable(),
      conditionId: z.string(),
      title: z.string(),
      slug: z.string(),
      transactionHash: z.string().nullable(),
    }),
  ),
};

export const activityOutput = {
  wallet: z.string(),
  count: z.number(),
  activities: z.array(
    z.object({
      type: z.string(),
      timestamp: z.number().nullable(),
      iso: z.string().nullable(),
      side: z.string().nullable(),
      outcome: z.string().nullable(),
      size: z.number().nullable(),
      usdcSize: z.number().nullable(),
      price: z.number().nullable(),
      conditionId: z.string().nullable(),
      title: z.string().nullable(),
      slug: z.string().nullable(),
      transactionHash: z.string().nullable(),
    }),
  ),
  truncated: z.boolean(),
};

export const openInterestOutput = {
  count: z.number(),
  totalValue: z.number(),
  openInterest: z.array(z.object({ market: z.string(), value: z.number().nullable() })),
};

export const closedPositionsOutput = {
  wallet: z.string(),
  count: z.number(),
  totalRealizedPnl: z.number(),
  positions: z.array(
    z.object({
      title: z.string(),
      slug: z.string(),
      outcome: z.string(),
      conditionId: z.string(),
      avgPrice: z.number().nullable(),
      totalBought: z.number().nullable(),
      realizedPnl: z.number().nullable(),
      curPrice: z.number().nullable(),
    }),
  ),
};

export const leaderboardOutput = {
  orderBy: z.string(),
  timePeriod: z.string(),
  count: z.number(),
  entries: z.array(
    z.object({
      rank: z.number(),
      wallet: z.string(),
      name: z.string().nullable(),
      pnl: z.number().nullable(),
      volume: z.number().nullable(),
    }),
  ),
};

// ---------------------------------------------------------------------------
// Paper-trading lab (SIMULATED — no real money, no trades placed)
// ---------------------------------------------------------------------------

const zBet = z.object({
  id: z.string(),
  slug: z.string(),
  outcome: z.string(),
  conditionId: z.string(),
  tokenId: z.string(),
  category: z.string(),
  sizeUsdc: z.number(),
  entryPrice: z.number(),
  shares: z.number(),
  pEstimate: z.number().nullable(),
  status: z.string(),
  openedIso: z.string(),
  markPrice: z.number().nullable(),
  value: z.number().nullable(),
  pnl: z.number().nullable(),
  note: z.string().nullable(),
});

export const paperOpenInput = {
  ...tokenSelector,
  size_usdc: z.number().positive().max(100000).describe("SIMULATED stake in USDC (virtual money — no real trade is placed)."),
  p_estimate: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe("Your probability estimate 0-1 for this outcome (used later for Brier/calibration scoring)."),
  category: z
    .enum(["crypto", "sports", "politics", "macro", "geopolitics", "other"])
    .default("other")
    .describe("Category for the taker-fee model (crypto highest, geopolitics free)."),
  note: z.string().max(500).optional().describe("Optional note, e.g. the hypothesis being tested."),
  response_format: responseFormat,
};

export const paperOpenOutput = {
  bet: zBet,
  kellyFull: z.number().nullable(),
  kellyHalf: z.number().nullable(),
  bankroll: z.number(),
};

export const paperStatusInput = {
  response_format: responseFormat,
};

export const paperStatusOutput = {
  bankroll: z.number(),
  openCount: z.number(),
  resolvedCount: z.number(),
  totalStaked: z.number(),
  realizedPnl: z.number(),
  unrealizedPnl: z.number(),
  roiPct: z.number().nullable(),
  hitRate: z.number().nullable(),
  ourBrier: z.number().nullable(),
  marketBrier: z.number().nullable(),
  bets: z.array(zBet),
};

export const paperCloseInput = {
  id: z.string().min(1).describe("The paper bet id to close (from polymarket_paper_status)."),
  response_format: responseFormat,
};

export const paperCloseOutput = {
  bet: zBet,
  bankroll: z.number(),
};

export const paperDeleteInput = {
  id: z.string().min(1).describe("The paper bet id to delete permanently (from polymarket_paper_status)."),
  response_format: responseFormat,
};

export const paperDeleteOutput = {
  bet: zBet,
  bankroll: z.number(),
};

export const paperResetInput = {
  confirm: z
    .boolean()
    .default(false)
    .describe("Must be true to proceed — this erases every SIMULATED bet in the local ledger."),
  bankroll: z
    .number()
    .positive()
    .max(100000)
    .optional()
    .describe("New virtual starting bankroll (default 1000). Virtual money — nothing real is moved."),
  response_format: responseFormat,
};

export const paperResetOutput = {
  bankroll: z.number(),
  deletedCount: z.number(),
};

// ---------------------------------------------------------------------------
// Analytics & automation
// ---------------------------------------------------------------------------

const zLoose = z.record(z.string(), z.unknown());

export const arbitrageInput = {
  event_slug: z.string().min(1).optional().describe("Scan one event's negRisk basket + its binary markets. Provide this OR scan_top."),
  scan_top: z.number().int().min(1).max(25).optional().describe("Sweep the top-N events by 24h volume. Provide this OR event_slug."),
  min_edge_pct: z.number().min(0).default(0.5).describe("Only flag arbs whose NET edge (after fees) ≥ this % (default 0.5)."),
  category: z.enum(["crypto", "sports", "politics", "macro", "geopolitics", "other"]).default("other").describe("Taker-fee assumption bucket (geopolitics = free)."),
  max_legs: z.number().int().min(2).max(20).default(12).describe("Skip baskets larger than this many legs (default 12)."),
  response_format: responseFormat,
};

export const arbitrageOutput = {
  scanned: z.object({ events: z.number(), markets: z.number(), tokensPriced: z.number() }),
  feePerShare: z.number(),
  category: z.string(),
  count: z.number(),
  arbs: z.array(
    z.object({
      type: z.string(),
      eventSlug: z.string().nullable(),
      title: z.string(),
      legs: z.array(z.object({ outcome: z.string(), slug: z.string(), tokenId: z.string(), bestAsk: z.number().nullable() })),
      grossCost: z.number(),
      grossEdge: z.number(),
      grossEdgePct: z.number(),
      netEdge: z.number(),
      netEdgePct: z.number(),
      executable: z
        .object({ sets: z.number(), notionalUsd: z.number(), estNetProfitUsd: z.number(), bottleneckLeg: z.number() })
        .nullable(),
    }),
  ),
};

export const xrayInput = {
  ...tokenSelector,
  history_interval: z.enum(["1h", "6h", "1d", "1w", "1m", "max"]).default("1d").describe("Price-history window (default 1d)."),
  trade_limit: z.number().int().min(1).max(50).default(10).describe("Recent trades to include (default 10)."),
  holder_limit: z.number().int().min(1).max(20).default(5).describe("Top holders per outcome (default 5)."),
  response_format: responseFormat,
};

export const xrayOutput = {
  tokenId: z.string(),
  outcome: z.string().nullable(),
  slug: z.string().nullable(),
  question: z.string().nullable(),
  detail: zLoose.nullable(),
  quote: zLoose.nullable(),
  whales: zLoose.nullable(),
  history: zLoose.nullable(),
  tape: z.array(zLoose).nullable(),
};

export const calibrationSnapshotInput = {
  query: z.string().min(1).optional().describe("Keyword to snapshot markets about; omit for top markets by volume."),
  limit: z.number().int().min(1).max(50).default(25).describe("Max markets to snapshot (default 25)."),
  min_volume: z.number().min(0).default(0).describe("Skip markets below this total volume (filters dead markets)."),
  response_format: responseFormat,
};

export const calibrationSnapshotOutput = {
  recorded: z.number(),
  skipped: z.number(),
  totalSnapshots: z.number(),
  byBucket: z.array(z.object({ bucket: z.number(), label: z.string(), count: z.number() })),
};

export const calibrationReportInput = {
  min_resolved: z.number().int().min(0).default(1).describe("Minimum resolved snapshots before computing metrics (default 1)."),
  response_format: responseFormat,
};

export const calibrationReportOutput = {
  totalSnapshots: z.number(),
  resolvedCount: z.number(),
  pendingCount: z.number(),
  brier: z.number().nullable(),
  ece: z.number().nullable(),
  curve: z.array(
    z.object({ bucket: z.number(), label: z.string(), n: z.number(), predictedMean: z.number(), observedFreq: z.number() }),
  ),
};

export const dailyDigestInput = {
  arb_scan_top: z.number().int().min(1).max(15).default(5).describe("Top-N events to scan for arbitrage (default 5)."),
  movers_limit: z.number().int().min(1).max(15).default(5).describe("How many top markets to check for 24h moves (default 5)."),
  response_format: responseFormat,
};

export const dailyDigestOutput = {
  generatedIso: z.string(),
  paper: zLoose,
  arbs: zLoose,
  movers: z.array(zLoose),
  calibration: zLoose,
};
