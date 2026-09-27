import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { normalizeMarket, type PolymarketClient } from "../client.js";
import { marketMarkdownBlock, renderError, renderResult, toMarketOutput } from "../format.js";
import { ResponseFormat, searchMarketsInput, searchMarketsOutput } from "../schemas.js";
import type { MarketSummary, RawMarket } from "../types.js";

export function registerSearchMarkets(server: McpServer, client: PolymarketClient): void {
  server.registerTool(
    "polymarket_search_markets",
    {
      title: "Search Polymarket markets",
      description: `Discover Polymarket markets by keyword, or list the highest-volume markets.

Use this first to find a market's slug and its current implied probability, then feed the slug into the other tools.

Args:
  - query (string, optional): keyword(s) like 'bitcoin' or 'election'. If omitted, returns the top markets by volume.
  - limit (number): max markets, 1-50 (default 10).
  - active_only (boolean): only open/unresolved markets (default true).
  - response_format ('markdown' | 'json'): default 'markdown'.

Returns: { count, query, markets: [{ slug, question, conditionId, outcomes:[{outcome, tokenId, price, impliedProbabilityPct}], volume, liquidity, volume24hr, endDate, active, closed, acceptingOrders, eventSlug }] }.

Examples:
  - "What markets are there about the Fed?" -> query="Fed".
  - "Show me the biggest markets right now" -> no query.
Note: 'price' is the implied probability of that outcome (0-1). For an executable price/spread, use polymarket_get_orderbook.`,
      inputSchema: searchMarketsInput,
      outputSchema: searchMarketsOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        let raw: RawMarket[];
        if (args.query) {
          const search = await client.searchPublic(args.query, args.limit);
          raw = (search.events ?? []).flatMap((e) => e.markets ?? []);
        } else {
          raw = await client.listMarkets({
            limit: args.limit,
            order: "volumeNum",
            ascending: false,
            ...(args.active_only ? { active: true, closed: false } : {}),
          });
        }

        // Normalize, optionally drop resolved markets, dedupe by slug, cap to limit.
        const deduped: MarketSummary[] = [];
        const seen = new Set<string>();
        for (const rm of raw) {
          const m = normalizeMarket(rm);
          if (!m.slug || seen.has(m.slug)) continue;
          if (args.active_only && m.closed) continue;
          seen.add(m.slug);
          deduped.push(m);
          if (deduped.length >= args.limit) break;
        }

        const structured = {
          count: deduped.length,
          query: args.query ?? null,
          markets: deduped.map(toMarketOutput),
        };

        if (deduped.length === 0) {
          const msg = args.query
            ? `No markets found for '${args.query}'. Try a broader keyword.`
            : "No markets returned.";
          return renderResult(args.response_format as ResponseFormat, msg, structured);
        }

        const header = args.query
          ? `# Polymarket search: "${args.query}" — ${deduped.length} market(s)`
          : `# Polymarket top markets by volume — ${deduped.length}`;
        const markdown = [header, "", ...deduped.map(marketMarkdownBlock)].join("\n\n");

        return renderResult(args.response_format as ResponseFormat, markdown, structured);
      } catch (error) {
        return renderError(error);
      }
    },
  );
}
