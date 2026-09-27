import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { normalizeMarket, PolymarketApiError, type PolymarketClient } from "../client.js";
import { compactUsd, renderError, renderResult, round } from "../format.js";
import { openInterestInput, openInterestOutput, ResponseFormat } from "../schemas.js";

export function registerGetOpenInterest(server: McpServer, client: PolymarketClient): void {
  server.registerTool(
    "polymarket_get_open_interest",
    {
      title: "Get Polymarket open interest",
      description: `Get the OPEN INTEREST (total value of outstanding positions) for one or more markets — a measure of how much capital is currently at stake.

Identify markets by conditionId(s), or pass a slug (resolved to its conditionId).

Args:
  - condition_ids (string[], optional): one or more market conditionIds (0x…). Provide this OR slug.
  - slug (string, optional): market slug (resolved to its conditionId). Provide this OR condition_ids.
  - response_format ('markdown' | 'json'): default 'markdown'.

Returns: { count, totalValue, openInterest:[{ market, value }] }.
Errors: "Provide either 'condition_ids' or 'slug'."; "No market found for slug…".`,
      inputSchema: openInterestInput,
      outputSchema: openInterestOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        let conditionIds = args.condition_ids ?? [];
        if (conditionIds.length === 0) {
          if (!args.slug) {
            throw new PolymarketApiError(400, "/oi", "Provide either 'condition_ids' or 'slug'.");
          }
          const rows = await client.getMarketsBySlug(args.slug);
          if (rows.length === 0) {
            throw new PolymarketApiError(
              404,
              "/markets",
              `No market found for slug '${args.slug}'. Verify it with polymarket_search_markets.`,
            );
          }
          conditionIds = [normalizeMarket(rows[0]!).conditionId].filter(Boolean);
        }

        const rows = await client.getOpenInterest(conditionIds);
        const openInterest = rows.map((r) => ({ market: r.market ?? "", value: r.value ?? null }));
        const totalValue = round(
          openInterest.reduce((s, o) => s + (o.value ?? 0), 0),
          2,
        );
        const structured = { count: openInterest.length, totalValue, openInterest };

        if (openInterest.length === 0) {
          return renderResult(args.response_format as ResponseFormat, "No open interest data.", structured);
        }

        const lines = openInterest.map((o) => `- \`${o.market.slice(0, 14)}…\` → ${compactUsd(o.value)}`);
        const markdown = [
          `# Open interest — ${openInterest.length} market(s) · total ${compactUsd(totalValue)}`,
          "",
          ...lines,
        ].join("\n");
        return renderResult(args.response_format as ResponseFormat, markdown, structured);
      } catch (error) {
        return renderError(error);
      }
    },
  );
}
