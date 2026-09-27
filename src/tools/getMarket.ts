import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { normalizeMarket, PolymarketApiError, type PolymarketClient } from "../client.js";
import {
  compactUsd,
  dateOnly,
  marketMarkdownBlock,
  renderError,
  renderResult,
  toMarketOutput,
} from "../format.js";
import { getMarketInput, getMarketOutput, ResponseFormat } from "../schemas.js";

export function registerGetMarket(server: McpServer, client: PolymarketClient): void {
  server.registerTool(
    "polymarket_get_market",
    {
      title: "Get one Polymarket market",
      description: `Fetch the full detail of a single market by its slug, including the CLOB token ids for each outcome.

Use this to follow a specific market you already know, or after a search to get the exact token ids needed by the order book / price history tools.

Args:
  - slug (string): the market slug (from polymarket_search_markets).
  - response_format ('markdown' | 'json'): default 'markdown'.

Returns: { market: { slug, question, conditionId, description, startDate, endDate, negRisk, enableOrderBook, acceptingOrders, active, closed, volume, liquidity, volume24hr, eventSlug, outcomes:[{outcome, tokenId, price, impliedProbabilityPct}] } }.

Errors: "No market found for slug '…'" if the slug is wrong — verify it with polymarket_search_markets.`,
      inputSchema: getMarketInput,
      outputSchema: getMarketOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const rows = await client.getMarketsBySlug(args.slug);
        if (rows.length === 0) {
          throw new PolymarketApiError(
            404,
            "/markets",
            `No market found for slug '${args.slug}'. Verify it with polymarket_search_markets.`,
          );
        }
        const raw = rows[0]!;
        const m = normalizeMarket(raw);

        const structured = {
          market: {
            ...toMarketOutput(m),
            startDate: m.startDate,
            negRisk: m.negRisk,
            enableOrderBook: m.enableOrderBook,
            description: m.description ?? null,
          },
        };

        const markdown = [
          marketMarkdownBlock(m),
          "",
          `- Condition id: \`${m.conditionId}\``,
          `- Opened: ${dateOnly(m.startDate)} · Order book: ${m.enableOrderBook ? "yes" : "no"} · negRisk: ${m.negRisk ? "yes" : "no"}`,
          `- Total volume: ${compactUsd(m.volume)} · Liquidity: ${compactUsd(m.liquidity)}`,
          "",
          "Outcomes / CLOB token ids:",
          ...m.outcomes.map(
            (o) => `- ${o.outcome}: \`${o.tokenId ?? "n/a"}\` (implied ${o.price === null ? "n/a" : `${(o.price * 100).toFixed(1)}%`})`,
          ),
          ...(m.description ? ["", `> ${m.description.slice(0, 400)}${m.description.length > 400 ? "…" : ""}`] : []),
        ].join("\n");

        return renderResult(args.response_format as ResponseFormat, markdown, structured);
      } catch (error) {
        return renderError(error);
      }
    },
  );
}
