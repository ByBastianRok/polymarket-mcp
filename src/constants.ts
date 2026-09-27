/**
 * Shared constants for the Polymarket MCP server.
 *
 * Three public, unauthenticated read APIs are used:
 *  - Gamma: markets, events, search
 *  - CLOB (read endpoints only): order book, prices, price history
 *  - Data: positions / P&L and market holders by wallet
 *
 * Order placement (authenticated CLOB) is intentionally NOT imported.
 */

export const GAMMA_BASE = "https://gamma-api.polymarket.com";
export const DATA_BASE = "https://data-api.polymarket.com";

/** Max characters in a single tool text response before we truncate/downsample. */
export const CHARACTER_LIMIT = 25000;

/**
 * Max rows kept in the activity feed's structured payload. The Data API allows up to 500 entries,
 * which is the widest response this server can emit; anything past this is dropped and flagged
 * with `truncated` rather than silently blowing up the caller's context.
 */
export const MAX_ACTIVITY_ROWS = 200;

/** Sent on every request so Polymarket can identify this client. */
export const USER_AGENT = "polymarket-mcp-server/1.0 (+read-only)";

/** Per-request network timeout. */
export const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * Retries for retryable failures (429 / 5xx / network). Gamma is rate limited to
 * ~60 req/min unauthenticated, so we back off exponentially rather than hammer it.
 */
export const MAX_RETRIES = 4;

export const SERVER_NAME = "polymarket-mcp-server";
export const SERVER_VERSION = "1.0.0";
