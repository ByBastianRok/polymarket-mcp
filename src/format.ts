/**
 * Formatting + result helpers shared by all tools.
 *
 * Keeps responses concise (markdown by default) while always attaching full
 * `structuredContent` for programmatic clients.
 */

import { PolymarketApiError } from "./client.js";
import { CHARACTER_LIMIT } from "./constants.js";
import { ResponseFormat } from "./schemas.js";
import type { MarketSummary } from "./types.js";

export function round(n: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

export function compactUsd(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "n/a";
  const abs = Math.abs(n);
  if (abs >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `$${(n / 1e3).toFixed(1)}k`;
  return `$${n.toFixed(2)}`;
}

export function pct(p: number | null | undefined, digits = 1): string {
  if (p === null || p === undefined || !Number.isFinite(p)) return "n/a";
  return `${(p * 100).toFixed(digits)}%`;
}

export function num(n: number | null | undefined, digits = 2): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "n/a";
  return n.toLocaleString("en-US", { maximumFractionDigits: digits });
}

export function signedUsd(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "n/a";
  const sign = n > 0 ? "+" : "";
  return `${sign}${compactUsd(n)}`;
}

export function dateOnly(iso: string | null | undefined): string {
  if (!iso) return "n/a";
  return iso.slice(0, 10);
}

export function isoFromUnix(sec: number): string {
  return new Date(sec * 1000).toISOString();
}

/** MarketSummary -> the JSON object advertised by `zMarket` in schemas.ts. */
export function toMarketOutput(m: MarketSummary) {
  return {
    slug: m.slug,
    question: m.question,
    conditionId: m.conditionId,
    outcomes: m.outcomes.map((o) => ({
      outcome: o.outcome,
      tokenId: o.tokenId,
      price: o.price,
      impliedProbabilityPct: o.price === null ? null : round(o.price * 100, 1),
    })),
    volume: m.volume,
    liquidity: m.liquidity,
    volume24hr: m.volume24hr,
    endDate: m.endDate,
    active: m.active,
    closed: m.closed,
    acceptingOrders: m.acceptingOrders,
    eventSlug: m.eventSlug,
  };
}

/** A compact markdown block for one market, reused by search + get_market. */
export function marketMarkdownBlock(m: MarketSummary): string {
  const implied =
    m.outcomes.map((o) => `${o.outcome} ${o.price === null ? "n/a" : pct(o.price)}`).join(" · ") || "n/a";
  const status = m.closed ? "CLOSED" : m.acceptingOrders ? "open" : "not accepting orders";
  return [
    `### ${m.question || m.slug}`,
    `- Slug: \`${m.slug}\``,
    `- Implied: ${implied}`,
    `- Volume: ${compactUsd(m.volume)} · Liquidity: ${compactUsd(m.liquidity)} · 24h: ${compactUsd(m.volume24hr)}`,
    `- Closes: ${dateOnly(m.endDate)} · ${status}`,
  ].join("\n");
}

/**
 * Cap a text payload so a single tool call can't flood the caller's context. Applied to the
 * MARKDOWN branch only — JSON text must stay parseable, and `structuredContent` is never touched,
 * so a capped response is still schema-valid and the full data is still reachable.
 */
export function capText(text: string, limit: number = CHARACTER_LIMIT): string {
  if (text.length <= limit) return text;
  const notice = `\n\n… [truncated: ${text.length} chars capped to ${limit} — narrow the query (a smaller \`limit\`) or use response_format 'json' for the full payload]`;
  return `${text.slice(0, Math.max(0, limit - notice.length))}${notice}`;
}

/** Cap a row list, reporting whether anything was dropped (for a `truncated` output field). */
export function capRows<T>(rows: T[], max: number): { rows: T[]; truncated: boolean } {
  if (rows.length <= max) return { rows, truncated: false };
  return { rows: rows.slice(0, max), truncated: true };
}

type TextResult = {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

/** Build a successful tool result: markdown text (or JSON) + structuredContent. */
export function renderResult(
  format: ResponseFormat,
  markdown: string,
  structured: Record<string, unknown>,
): TextResult {
  const text = format === ResponseFormat.JSON ? JSON.stringify(structured, null, 2) : capText(markdown);
  return {
    content: [{ type: "text", text }],
    structuredContent: structured,
  };
}

/** Build an error tool result with an actionable message. */
export function renderError(error: unknown): TextResult {
  let message: string;
  if (error instanceof PolymarketApiError) {
    message = error.message;
  } else if (error instanceof Error) {
    message = error.message;
  } else {
    message = String(error);
  }
  return {
    content: [{ type: "text", text: `Error: ${message}` }],
    isError: true,
  };
}
