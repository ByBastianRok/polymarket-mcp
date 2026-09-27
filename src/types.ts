/**
 * Type definitions.
 *
 * `Raw*` interfaces mirror the (loosely-typed) JSON that Polymarket returns — many
 * fields are optional or arrive as JSON-encoded strings. `normalizeMarket` in
 * client.ts converts a RawMarket into the clean `MarketSummary` the tools use.
 */

/** A Gamma market as returned by /markets and /public-search (fields we care about). */
export interface RawMarket {
  id?: string;
  question?: string;
  conditionId?: string;
  slug?: string;
  description?: string;
  endDate?: string;
  startDate?: string;
  // These three arrive as JSON-encoded STRINGS, e.g. "[\"Yes\", \"No\"]".
  outcomes?: string | string[];
  outcomePrices?: string | string[];
  clobTokenIds?: string | string[];
  volume?: string | number;
  volumeNum?: number;
  liquidity?: string | number;
  liquidityNum?: number;
  volume24hr?: number;
  active?: boolean;
  closed?: boolean;
  acceptingOrders?: boolean;
  enableOrderBook?: boolean;
  negRisk?: boolean;
  events?: Array<{ slug?: string; title?: string }>;
}

/** One outcome of a market, paired with its CLOB token id and implied price. */
export interface OutcomeToken {
  outcome: string;
  tokenId: string | null;
  /** Implied price 0..1 for this outcome (≈ probability). */
  price: number | null;
}

/** Cleaned, tool-facing view of a market. */
export interface MarketSummary {
  slug: string;
  question: string;
  conditionId: string;
  outcomes: OutcomeToken[];
  volume: number | null;
  liquidity: number | null;
  volume24hr: number | null;
  endDate: string | null;
  startDate: string | null;
  active: boolean;
  closed: boolean;
  acceptingOrders: boolean;
  enableOrderBook: boolean;
  negRisk: boolean;
  eventSlug: string | null;
  description?: string;
}

/** CLOB /book response. bids/asks are [{price,size}] as strings. */
export interface RawBook {
  market?: string;
  asset_id?: string;
  timestamp?: string;
  hash?: string;
  bids?: Array<{ price: string; size: string }>;
  asks?: Array<{ price: string; size: string }>;
}

/** CLOB /prices-history response. t = unix seconds, p = price 0..1. */
export interface RawPricesHistory {
  history?: Array<{ t: number; p: number }>;
}

/** Data /positions response element. */
export interface RawPosition {
  proxyWallet?: string;
  asset?: string;
  conditionId?: string;
  size?: number;
  avgPrice?: number;
  initialValue?: number;
  currentValue?: number;
  cashPnl?: number;
  percentPnl?: number;
  realizedPnl?: number;
  percentRealizedPnl?: number;
  curPrice?: number;
  redeemable?: boolean;
  title?: string;
  slug?: string;
  outcome?: string;
  outcomeIndex?: number;
  endDate?: string;
  negativeRisk?: boolean;
}

/** Data /value response element. */
export interface RawValue {
  user?: string;
  value?: number;
}

/** Data /holders response element (one per outcome token). */
export interface RawHolderGroup {
  token?: string;
  holders?: Array<{
    proxyWallet?: string;
    name?: string;
    pseudonym?: string;
    amount?: number;
    outcomeIndex?: number;
    displayUsernamePublic?: boolean;
    verified?: boolean;
  }>;
}

/** Gamma /events element. Flat fields; nested `markets[]` are raw markets → normalizeMarket. */
export interface RawEvent {
  id?: string;
  ticker?: string;
  slug?: string;
  title?: string;
  description?: string;
  startDate?: string;
  endDate?: string;
  active?: boolean;
  closed?: boolean;
  liquidity?: string | number;
  volume?: string | number;
  volume24hr?: number;
  openInterest?: number;
  negRisk?: boolean;
  commentCount?: number;
  markets?: RawMarket[];
}

/** Data /trades element — a market's tape or a wallet's trade history. */
export interface RawTrade {
  proxyWallet?: string;
  side?: string;
  asset?: string;
  conditionId?: string;
  size?: number;
  price?: number;
  timestamp?: number;
  title?: string;
  slug?: string;
  eventSlug?: string;
  outcome?: string;
  outcomeIndex?: number;
  name?: string;
  pseudonym?: string;
  transactionHash?: string;
}

/** Data /activity element — full wallet feed (trades, splits, merges, redeems, …). */
export interface RawActivity {
  proxyWallet?: string;
  timestamp?: number;
  conditionId?: string;
  type?: string;
  size?: number;
  usdcSize?: number;
  price?: number;
  asset?: string;
  side?: string;
  outcome?: string;
  outcomeIndex?: number;
  title?: string;
  slug?: string;
  eventSlug?: string;
  transactionHash?: string;
}

/** Data /oi element — open interest for a market. */
export interface RawOpenInterest {
  market?: string;
  value?: number;
}

/** Data /closed-positions element — realized-PnL history for a wallet. */
export interface RawClosedPosition {
  proxyWallet?: string;
  asset?: string;
  conditionId?: string;
  avgPrice?: number;
  totalBought?: number;
  realizedPnl?: number;
  curPrice?: number;
  title?: string;
  slug?: string;
  outcome?: string;
  outcomeIndex?: number;
  endDate?: string;
}

/** Data /v1/leaderboard element — trader ranking (note: `rank` arrives as a string). */
export interface RawLeaderboardEntry {
  rank?: string | number;
  proxyWallet?: string;
  userName?: string;
  xUsername?: string;
  verifiedBadge?: boolean;
  vol?: number;
  pnl?: number;
}
