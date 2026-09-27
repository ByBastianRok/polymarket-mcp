/**
 * Polymarket API client.
 *
 * One small class that talks to the three read APIs (Gamma / CLOB / Data):
 * the CLOB reads go through the official `@polymarket/client` SDK (read-only,
 * no keys — see clobSdk.ts); Gamma / Data go over native `fetch`, with:
 *   - exponential backoff + jitter on 429 / 5xx / network errors (respects Retry-After)
 *   - actionable errors (PolymarketApiError carries the HTTP status)
 *   - the identifier plumbing that makes Polymarket usable: parsing the
 *     JSON-encoded string fields (`outcomes`, `outcomePrices`, `clobTokenIds`)
 *     and resolving a human `slug` + outcome into the 77-digit CLOB `token_id`.
 *
 * No private keys. No authenticated CLOB endpoints. Nothing here mutates state.
 */

import {
  DATA_BASE,
  DEFAULT_TIMEOUT_MS,
  GAMMA_BASE,
  MAX_RETRIES,
  USER_AGENT,
} from "./constants.js";
import {
  fetchLastTradePrice,
  fetchMidpoint,
  fetchOrderBook,
  fetchOrderBooks,
  fetchPrice,
  fetchPriceHistory,
  fetchPrices,
  fetchSpread,
  mapDecimal,
  OrderSide,
  publicClient,
  SDK_INTERVALS,
  sdkOrderBookToRawBook,
  sdkPricesToRecord,
  sdkPriceHistoryToRaw,
} from "./clobSdk.js";
import type {
  MarketSummary,
  OutcomeToken,
  RawActivity,
  RawBook,
  RawClosedPosition,
  RawEvent,
  RawHolderGroup,
  RawLeaderboardEntry,
  RawMarket,
  RawOpenInterest,
  RawPosition,
  RawPricesHistory,
  RawTrade,
  RawValue,
} from "./types.js";

/** Error type that preserves the HTTP status so tools can craft useful messages. */
export class PolymarketApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly endpoint: string,
    message: string,
  ) {
    super(message);
    this.name = "PolymarketApiError";
  }
}

type QueryValue = string | number | boolean | undefined | Array<string | number>;

interface GetOptions {
  params?: Record<string, QueryValue>;
  timeoutMs?: number;
  retries?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Delay before the next retry: honor Retry-After, else exponential + jitter. */
function backoffDelayMs(attempt: number, res?: Response): number {
  const retryAfter = res?.headers.get("retry-after");
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (!Number.isNaN(seconds)) return Math.min(seconds * 1000, 15_000);
  }
  const base = Math.min(500 * 2 ** attempt, 8_000);
  return base + Math.floor(Math.random() * 250);
}

function statusMessage(status: number, endpoint: string, body: string): string {
  const detail = body ? ` — ${body.slice(0, 200)}` : "";
  switch (status) {
    case 400:
      return `Bad request to ${endpoint}. Check the parameters${detail}`;
    case 404:
      return `Not found: ${endpoint}. Double-check the id/slug/wallet${detail}`;
    case 429:
      return `Rate limited by Polymarket on ${endpoint}. Gamma allows ~60 req/min unauthenticated — slow down and retry.`;
    default:
      return `Polymarket API error ${status} on ${endpoint}${detail}`;
  }
}

/**
 * Translate an error thrown by the SDK (duck-typed on `status` / `retryAfter`)
 * into our `PolymarketApiError`, so CLOB reads keep the same actionable-error
 * path and status-based messaging as the REST calls. Always throws.
 */
function mapSdkError(error: unknown, endpoint: string): never {
  if (error && typeof error === "object") {
    const e = error as { status?: unknown; retryAfter?: unknown; message?: unknown };
    if (typeof e.status === "number") {
      const body = typeof e.message === "string" ? e.message : "";
      throw new PolymarketApiError(e.status, endpoint, statusMessage(e.status, endpoint, body));
    }
    if (e.retryAfter !== undefined) {
      throw new PolymarketApiError(429, endpoint, statusMessage(429, endpoint, ""));
    }
  }
  const reason = error instanceof Error ? error.message : String(error);
  throw new PolymarketApiError(0, endpoint, `CLOB request to ${endpoint} failed: ${reason}`);
}

async function safeBodyText(res: Response): Promise<string> {
  try {
    return (await res.text()).trim();
  } catch {
    return "";
  }
}

/** GET a JSON endpoint with retry/backoff. Throws PolymarketApiError on failure. */
async function httpGetJson<T>(base: string, path: string, opts: GetOptions = {}): Promise<T> {
  const url = new URL(path, base);
  for (const [key, value] of Object.entries(opts.params ?? {})) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      // Repeat the key for array params, e.g. ?market=a&market=b (used by /oi, /activity).
      for (const v of value) if (v !== undefined) url.searchParams.append(key, String(v));
    } else {
      url.searchParams.set(key, String(value));
    }
  }

  const retries = opts.retries ?? MAX_RETRIES;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: "GET",
        headers: { Accept: "application/json", "User-Agent": USER_AGENT },
        signal: controller.signal,
      });

      // Retryable server-side conditions.
      if (res.status === 429 || res.status >= 500) {
        if (attempt < retries) {
          await sleep(backoffDelayMs(attempt, res));
          continue;
        }
        throw new PolymarketApiError(
          res.status,
          url.pathname,
          statusMessage(res.status, url.pathname, await safeBodyText(res)),
        );
      }

      if (!res.ok) {
        throw new PolymarketApiError(
          res.status,
          url.pathname,
          statusMessage(res.status, url.pathname, await safeBodyText(res)),
        );
      }

      return (await res.json()) as T;
    } catch (error) {
      // A non-retryable API error: surface immediately.
      if (error instanceof PolymarketApiError) throw error;
      // Network error / abort / timeout: retry unless we're out of attempts.
      lastError = error;
      if (attempt < retries) {
        await sleep(backoffDelayMs(attempt));
        continue;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  const reason = lastError instanceof Error ? lastError.message : String(lastError);
  throw new PolymarketApiError(
    0,
    url.pathname,
    `Network error reaching ${url.pathname} after ${retries + 1} attempts: ${reason}`,
  );
}

/** Parse a value that may be a real array or a JSON-encoded string array. */
function parseStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v));
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.startsWith("[")) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return parsed.map((v) => String(v));
      } catch {
        /* fall through */
      }
    }
  }
  return [];
}

function toNumberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * Turn a raw Gamma market into the clean shape the tools use.
 *
 * The core Polymarket gotcha lives here: `outcomes`, `outcomePrices` and
 * `clobTokenIds` come back as JSON-encoded strings and must be zipped together,
 * index by index, so each outcome (e.g. "Yes") is paired with its 77-digit CLOB
 * token id and its implied price.
 */
export function normalizeMarket(raw: RawMarket): MarketSummary {
  const outcomeLabels = parseStringArray(raw.outcomes);
  const tokenIds = parseStringArray(raw.clobTokenIds);
  const prices = parseStringArray(raw.outcomePrices);

  const outcomes: OutcomeToken[] = outcomeLabels.map((label, i) => ({
    outcome: label,
    tokenId: tokenIds[i] ?? null,
    price: toNumberOrNull(prices[i]),
  }));

  return {
    slug: raw.slug ?? "",
    question: raw.question ?? "",
    conditionId: raw.conditionId ?? "",
    outcomes,
    volume: raw.volumeNum ?? toNumberOrNull(raw.volume),
    liquidity: raw.liquidityNum ?? toNumberOrNull(raw.liquidity),
    volume24hr: raw.volume24hr ?? null,
    endDate: raw.endDate ?? null,
    startDate: raw.startDate ?? null,
    active: raw.active ?? false,
    closed: raw.closed ?? false,
    acceptingOrders: raw.acceptingOrders ?? false,
    enableOrderBook: raw.enableOrderBook ?? false,
    negRisk: raw.negRisk ?? false,
    eventSlug: raw.events?.[0]?.slug ?? null,
    description: raw.description,
  };
}

/** Result of resolving an identifier down to a single CLOB token. */
export interface ResolvedToken {
  tokenId: string;
  outcome?: string;
  market?: MarketSummary;
}

export class PolymarketClient {
  // ---- Gamma (markets / search) ----

  /** Fetch market(s) by their human-readable slug. Returns [] if none. */
  async getMarketsBySlug(slug: string): Promise<RawMarket[]> {
    return httpGetJson<RawMarket[]>(GAMMA_BASE, "/markets", { params: { slug } });
  }

  /** List markets with server-side filters/ordering (used for "top markets"). */
  async listMarkets(params: Record<string, QueryValue>): Promise<RawMarket[]> {
    return httpGetJson<RawMarket[]>(GAMMA_BASE, "/markets", { params });
  }

  /** Keyword search across events/markets/profiles. */
  async searchPublic(
    query: string,
    limitPerType: number,
  ): Promise<{ events?: Array<{ markets?: RawMarket[] }> }> {
    return httpGetJson(GAMMA_BASE, "/public-search", {
      params: { q: query, limit_per_type: limitPerType },
    });
  }

  /** Fetch a single event (with its markets) by slug. */
  async getEventBySlug(slug: string): Promise<RawEvent> {
    return httpGetJson<RawEvent>(GAMMA_BASE, `/events/slug/${encodeURIComponent(slug)}`);
  }

  /** List events with server-side filters/ordering (used for "top events"). */
  async listEvents(params: Record<string, QueryValue>): Promise<RawEvent[]> {
    return httpGetJson<RawEvent[]>(GAMMA_BASE, "/events", { params });
  }

  // ---- CLOB (read-only book / prices) ----

  async getBook(tokenId: string): Promise<RawBook> {
    try {
      const ob = await fetchOrderBook(publicClient(), { tokenId } as Parameters<typeof fetchOrderBook>[1]);
      return sdkOrderBookToRawBook(ob, tokenId);
    } catch (error) {
      mapSdkError(error, "/book");
    }
  }

  async getPricesHistory(params: {
    market: string;
    interval?: string;
    startTs?: number;
    endTs?: number;
    fidelity?: number;
  }): Promise<RawPricesHistory> {
    const req: Record<string, unknown> = { tokenId: params.market };
    if (params.fidelity !== undefined) req.fidelity = params.fidelity;
    if (params.startTs !== undefined) req.startTs = params.startTs;
    if (params.endTs !== undefined) req.endTs = params.endTs;
    if (params.interval === "1m") {
      // The SDK's interval enum has no "1m" — translate it to a 30-day window.
      const now = Math.floor(Date.now() / 1000);
      req.startTs = now - 30 * 24 * 60 * 60;
      req.endTs = now;
    } else if (params.interval && SDK_INTERVALS[params.interval]) {
      req.interval = SDK_INTERVALS[params.interval];
    }
    try {
      const points = await fetchPriceHistory(
        publicClient(),
        req as unknown as Parameters<typeof fetchPriceHistory>[1],
      );
      return sdkPriceHistoryToRaw(points);
    } catch (error) {
      mapSdkError(error, "/prices-history");
    }
  }

  // ---- CLOB quick quotes (SDK): midpoint / spread / price / last trade ----

  /** Mid price (≈ implied probability, 0..1) for a token. */
  async getMidpoint(tokenId: string): Promise<number | null> {
    try {
      return mapDecimal(await fetchMidpoint(publicClient(), { tokenId } as Parameters<typeof fetchMidpoint>[1]));
    } catch (error) {
      mapSdkError(error, "/midpoint");
    }
  }

  /** Bid-ask spread for a token. */
  async getSpread(tokenId: string): Promise<number | null> {
    try {
      return mapDecimal(await fetchSpread(publicClient(), { tokenId } as Parameters<typeof fetchSpread>[1]));
    } catch (error) {
      mapSdkError(error, "/spread");
    }
  }

  /** Best price on one side of the book: side "BUY" = best bid, "SELL" = best ask. */
  async getPrice(tokenId: string, side: "BUY" | "SELL"): Promise<number | null> {
    try {
      return mapDecimal(
        await fetchPrice(publicClient(), { tokenId, side: OrderSide[side] } as Parameters<typeof fetchPrice>[1]),
      );
    } catch (error) {
      mapSdkError(error, "/price");
    }
  }

  /** Last matched trade price + side for a token. */
  async getLastTradePrice(tokenId: string): Promise<{ price: number | null; side: string | null }> {
    try {
      const res = await fetchLastTradePrice(
        publicClient(),
        { tokenId } as Parameters<typeof fetchLastTradePrice>[1],
      );
      if (!res) return { price: null, side: null };
      const r = res as { price?: unknown; side?: unknown };
      return { price: mapDecimal(r.price), side: r.side == null ? null : String(r.side) };
    } catch (error) {
      mapSdkError(error, "/last-trade-price");
    }
  }

  /** Best bid ("BUY") or ask ("SELL") for many tokens in one batched call (chunked ≤50). */
  async getPricesBatch(tokenIds: string[], side: "BUY" | "SELL"): Promise<Map<string, number | null>> {
    const result = new Map<string, number | null>();
    for (let i = 0; i < tokenIds.length; i += 50) {
      const chunk = tokenIds.slice(i, i + 50);
      try {
        const req = chunk.map((id) => ({ assetId: id, side: OrderSide[side] }));
        const prices = await fetchPrices(publicClient(), req as unknown as Parameters<typeof fetchPrices>[1]);
        const rec = sdkPricesToRecord(prices as Record<string, { BUY?: unknown; SELL?: unknown }>);
        for (const id of chunk) {
          const v = rec[id];
          result.set(id, side === "SELL" ? (v?.ask ?? null) : (v?.bid ?? null));
        }
      } catch (error) {
        mapSdkError(error, "/prices");
      }
    }
    return result;
  }

  /** Full order books for many tokens in one batched call (chunked ≤50), preserving request order. */
  async getBooks(tokenIds: string[]): Promise<RawBook[]> {
    const out: RawBook[] = [];
    for (let i = 0; i < tokenIds.length; i += 50) {
      const chunk = tokenIds.slice(i, i + 50);
      try {
        const req = chunk.map((id) => ({ assetId: id })) as unknown as Parameters<typeof fetchOrderBooks>[1];
        const books = await fetchOrderBooks(publicClient(), req);
        chunk.forEach((id, j) => out.push(sdkOrderBookToRawBook(books[j] ?? {}, id)));
      } catch (error) {
        mapSdkError(error, "/books");
      }
    }
    return out;
  }

  // ---- Data (positions / holders) ----

  async getPositions(params: Record<string, QueryValue>): Promise<RawPosition[]> {
    return httpGetJson<RawPosition[]>(DATA_BASE, "/positions", { params });
  }

  async getValue(user: string): Promise<RawValue[]> {
    return httpGetJson<RawValue[]>(DATA_BASE, "/value", { params: { user } });
  }

  async getHolders(conditionId: string, limit: number): Promise<RawHolderGroup[]> {
    return httpGetJson<RawHolderGroup[]>(DATA_BASE, "/holders", {
      params: { market: conditionId, limit },
    });
  }

  /** Recent trades: a market's tape (params.market) or a wallet's history (params.user). */
  async getTrades(params: Record<string, QueryValue>): Promise<RawTrade[]> {
    return httpGetJson<RawTrade[]>(DATA_BASE, "/trades", { params });
  }

  /** A wallet's full activity feed (trades, splits, merges, redeems, …). */
  async getActivity(params: Record<string, QueryValue>): Promise<RawActivity[]> {
    return httpGetJson<RawActivity[]>(DATA_BASE, "/activity", { params });
  }

  /** Open interest for one or more markets (by conditionId). */
  async getOpenInterest(conditionIds: string[]): Promise<RawOpenInterest[]> {
    return httpGetJson<RawOpenInterest[]>(DATA_BASE, "/oi", { params: { market: conditionIds } });
  }

  /** A wallet's closed (resolved) positions with realized PnL. */
  async getClosedPositions(params: Record<string, QueryValue>): Promise<RawClosedPosition[]> {
    return httpGetJson<RawClosedPosition[]>(DATA_BASE, "/closed-positions", { params });
  }

  /** Trader leaderboard by PnL or volume. */
  async getLeaderboard(params: Record<string, QueryValue>): Promise<RawLeaderboardEntry[]> {
    return httpGetJson<RawLeaderboardEntry[]>(DATA_BASE, "/v1/leaderboard", { params });
  }

  // ---- Identifier resolution (the ergonomic glue) ----

  /**
   * Resolve the target CLOB token id from either an explicit `tokenId`, or a
   * `slug` + `outcome` pair (resolved via Gamma). This is what lets the CLOB
   * tools accept a friendly slug while still speaking the 77-digit token id that
   * the order book actually keys on.
   */
  async resolveToken(input: {
    tokenId?: string;
    slug?: string;
    outcome?: string;
  }): Promise<ResolvedToken> {
    if (input.tokenId) return { tokenId: input.tokenId };

    if (input.slug) {
      const markets = await this.getMarketsBySlug(input.slug);
      if (markets.length === 0) {
        throw new PolymarketApiError(
          404,
          "/markets",
          `No market found for slug '${input.slug}'. Find the correct slug with polymarket_search_markets.`,
        );
      }
      const market = normalizeMarket(markets[0]!);
      if (market.outcomes.length === 0) {
        throw new PolymarketApiError(
          404,
          "/markets",
          `Market '${input.slug}' has no outcomes/tokens exposed (it may not have an order book).`,
        );
      }

      // Default to the first outcome ("Yes" for a standard binary market).
      const wanted = (input.outcome ?? market.outcomes[0]!.outcome).toLowerCase();
      const match = market.outcomes.find((o) => o.outcome.toLowerCase() === wanted);
      if (!match) {
        const available = market.outcomes.map((o) => o.outcome).join(", ");
        throw new PolymarketApiError(
          400,
          "/markets",
          `Outcome '${input.outcome}' not found for '${input.slug}'. Available outcomes: ${available}.`,
        );
      }
      if (!match.tokenId) {
        throw new PolymarketApiError(
          404,
          "/markets",
          `No CLOB token id for outcome '${match.outcome}' of '${input.slug}'.`,
        );
      }
      return { tokenId: match.tokenId, outcome: match.outcome, market };
    }

    throw new PolymarketApiError(
      400,
      "",
      "Provide either 'token_id', or 'slug' together with 'outcome'.",
    );
  }
}
