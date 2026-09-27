import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { normalizeMarket, PolymarketApiError, type PolymarketClient } from "../client.js";
import { num, renderError, renderResult, round } from "../format.js";
import { holdersInput, holdersOutput, ResponseFormat } from "../schemas.js";
import type { MarketSummary } from "../types.js";

function shortWallet(addr: string): string {
  return addr ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : "anon";
}

export function registerGetMarketHolders(server: McpServer, client: PolymarketClient): void {
  server.registerTool(
    "polymarket_get_market_holders",
    {
      title: "Get Polymarket market holders (whales)",
      description: `Get the largest holders of each outcome in a market — the "whales" with the most exposure.

Useful to see who is positioned on each side and how concentrated a market is. Identify the market by slug (preferred, so outcomes get named) OR conditionId.

Args:
  - slug (string, optional): market slug. Provide this OR condition_id.
  - condition_id (string, optional): market conditionId (0x…). Provide this OR slug.
  - limit (number): top holders per outcome, 1-20 (default 5).
  - response_format ('markdown' | 'json'): default 'markdown'.

Returns: { conditionId, slug, question, outcomes:[{ outcome, tokenId, holders:[{ rank, name, wallet, amountShares }] }] }.

Notes: amounts are share counts (each resolves to $1 if that outcome wins). Anonymous holders show a shortened wallet. This is per-market holder ranking, not a global leaderboard.
Errors: "Provide either 'condition_id' or 'slug'"; "No market found for slug…".`,
      inputSchema: holdersInput,
      outputSchema: holdersOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        if (!args.condition_id && !args.slug) {
          throw new PolymarketApiError(400, "", "Provide either 'condition_id' or 'slug'.");
        }

        let conditionId = args.condition_id ?? "";
        let market: MarketSummary | undefined;

        if (args.slug) {
          const rows = await client.getMarketsBySlug(args.slug);
          if (rows.length === 0) {
            throw new PolymarketApiError(
              404,
              "/markets",
              `No market found for slug '${args.slug}'. Verify it with polymarket_search_markets.`,
            );
          }
          market = normalizeMarket(rows[0]!);
          conditionId = market.conditionId;
        } else if (conditionId) {
          // Best-effort enrichment so outcomes can be named (optional).
          try {
            const rows = await client.listMarkets({ condition_ids: conditionId, limit: 1 });
            if (rows.length > 0) market = normalizeMarket(rows[0]!);
          } catch {
            /* labels are optional */
          }
        }

        const groups = await client.getHolders(conditionId, args.limit);

        const tokenToOutcome = new Map<string, string>();
        if (market) {
          for (const o of market.outcomes) {
            if (o.tokenId) tokenToOutcome.set(o.tokenId, o.outcome);
          }
        }

        const outcomes = groups.map((g) => {
          const token = g.token ?? "";
          const idxLabel =
            g.holders && g.holders[0]?.outcomeIndex !== undefined
              ? `Outcome ${g.holders[0]!.outcomeIndex}`
              : "Outcome";
          const outcome = tokenToOutcome.get(token) ?? idxLabel;
          const holders = (g.holders ?? []).slice(0, args.limit).map((h, i) => {
            const name = h.name || h.pseudonym || shortWallet(h.proxyWallet ?? "");
            return {
              rank: i + 1,
              name,
              wallet: h.proxyWallet ?? "",
              amountShares: round(h.amount ?? 0, 2),
            };
          });
          return { outcome, tokenId: token, holders };
        });

        const structured = {
          conditionId,
          slug: market?.slug ?? args.slug ?? null,
          question: market?.question ?? null,
          outcomes,
        };

        const sections: string[] = [];
        for (const o of outcomes) {
          sections.push(`## ${o.outcome} — top ${o.holders.length}`);
          if (o.holders.length === 0) {
            sections.push("  (no holders)");
          } else {
            for (const h of o.holders) {
              sections.push(`  ${h.rank}. ${h.name} — ${num(h.amountShares)} shares (${shortWallet(h.wallet)})`);
            }
          }
        }

        const markdown = [
          `# Holders — ${market?.question ?? conditionId}`,
          `Condition: \`${conditionId}\``,
          "",
          ...sections,
        ].join("\n");

        return renderResult(args.response_format as ResponseFormat, markdown, structured);
      } catch (error) {
        return renderError(error);
      }
    },
  );
}
