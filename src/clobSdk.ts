/**
 * Official Polymarket SDK (`@polymarket/client`) — read-only CLOB transport.
 *
 * Isolated here so the rest of the server keeps its native-`fetch` REST client
 * for the Gamma and Data APIs. `createPublicClient()` needs NO keys, signer,
 * wallet, or chainId — it only reads. The order-placement (`createSecureClient`)
 * path is never imported, so no wallet/crypto libraries are pulled in.
 *
 * The mappers below are PURE (no network) so they can be unit-tested offline,
 * and they translate the SDK's typed responses back into the same `RawBook` /
 * `RawPricesHistory` shapes the existing tools already consume — which is why
 * `getOrderbook.ts` / `getPriceHistory.ts` (and their outputs) do not change.
 */

import { createPublicClient, OrderSide, PriceHistoryInterval } from "@polymarket/client";
import {
  fetchLastTradePrice,
  fetchMidpoint,
  fetchOrderBook,
  fetchOrderBooks,
  fetchPrice,
  fetchPriceHistory,
  fetchPrices,
  fetchSpread,
} from "@polymarket/client/actions";
import type { RawBook, RawPricesHistory } from "./types.js";

type PublicClient = ReturnType<typeof createPublicClient>;

let _client: PublicClient | undefined;

/** Lazily create one shared read-only public client (production, no credentials). */
export function publicClient(): PublicClient {
  return (_client ??= createPublicClient());
}

/** Parse an SDK decimal (branded string) — or anything — into a finite number, else null. */
export function mapDecimal(d: unknown): number | null {
  if (d === null || d === undefined || d === "") return null;
  const n = Number(d);
  return Number.isFinite(n) ? n : null;
}

/** One `{price,size}` level, loosely typed so this stays a pure, SDK-agnostic mapper. */
interface LooseLevel {
  price: unknown;
  size: unknown;
}

/** Minimal structural view of the SDK `OrderBook` this mapper reads. */
interface LooseOrderBook {
  assetId?: unknown;
  conditionId?: unknown;
  timestamp?: unknown;
  hash?: unknown;
  bids?: LooseLevel[];
  asks?: LooseLevel[];
}

/**
 * SDK `OrderBook` -> the `RawBook` shape the order-book tool already consumes.
 * The SDK returns `price`/`size` as strings, so `parseLevels` in getOrderbook.ts
 * works unchanged. `timestamp` (epoch ms) is stringified like the old REST field.
 */
export function sdkOrderBookToRawBook(ob: LooseOrderBook, tokenId: string): RawBook {
  const level = (l: LooseLevel) => ({ price: String(l.price), size: String(l.size) });
  return {
    market: ob.conditionId == null ? undefined : String(ob.conditionId),
    asset_id: ob.assetId == null ? tokenId : String(ob.assetId),
    timestamp: ob.timestamp == null ? undefined : String(ob.timestamp),
    hash: ob.hash == null ? undefined : String(ob.hash),
    bids: (ob.bids ?? []).map(level),
    asks: (ob.asks ?? []).map(level),
  };
}

/** SDK `PriceHistoryPoint[]` -> the `RawPricesHistory` shape (identical `{t,p}` elements). */
export function sdkPriceHistoryToRaw(points: Array<{ t: number; p: number }> | undefined): RawPricesHistory {
  return { history: (points ?? []).map((pt) => ({ t: pt.t, p: pt.p })) };
}

/**
 * Our public interval strings -> the SDK's `PriceHistoryInterval` enum.
 * NOTE: the SDK has no `1m` — the client translates `1m` to a 30-day startTs/endTs window.
 */
export const SDK_INTERVALS: Record<string, PriceHistoryInterval> = {
  "1h": PriceHistoryInterval.ONE_HOUR,
  "6h": PriceHistoryInterval.SIX_HOURS,
  "1d": PriceHistoryInterval.ONE_DAY,
  "1w": PriceHistoryInterval.ONE_WEEK,
  max: PriceHistoryInterval.MAX,
};

/**
 * SDK batch `fetchPrices` response (`{ assetId: { BUY?, SELL? } }`) -> `{ assetId: { bid, ask } }`.
 * Mirrors the single-quote semantics: SELL = best ask, BUY = best bid.
 */
export function sdkPricesToRecord(
  prices: Record<string, { BUY?: unknown; SELL?: unknown }> | undefined,
): Record<string, { bid: number | null; ask: number | null }> {
  const out: Record<string, { bid: number | null; ask: number | null }> = {};
  for (const [id, v] of Object.entries(prices ?? {})) {
    out[id] = { bid: mapDecimal(v?.BUY), ask: mapDecimal(v?.SELL) };
  }
  return out;
}

export {
  OrderSide,
  fetchLastTradePrice,
  fetchMidpoint,
  fetchOrderBook,
  fetchOrderBooks,
  fetchPrice,
  fetchPriceHistory,
  fetchPrices,
  fetchSpread,
};
