import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { PolymarketClient } from "../client.js";
import { compactUsd, renderError, renderResult, signedUsd } from "../format.js";
import { leaderboardInput, leaderboardOutput, ResponseFormat } from "../schemas.js";
import type { RawLeaderboardEntry } from "../types.js";

export function toLeaderboardOutput(e: RawLeaderboardEntry, i: number) {
  const rank = e.rank === undefined ? i + 1 : Number(e.rank);
  return {
    rank: Number.isFinite(rank) ? rank : i + 1,
    wallet: e.proxyWallet ?? "",
    name: e.userName || null,
    pnl: e.pnl ?? null,
    volume: e.vol ?? null,
  };
}

export function registerGetLeaderboard(server: McpServer, client: PolymarketClient): void {
  server.registerTool(
    "polymarket_get_leaderboard",
    {
      title: "Get Polymarket trader leaderboard",
      description: `Get the trader LEADERBOARD — top wallets ranked by realized profit (PnL) or traded volume over a time window.

Args:
  - order_by ('PNL' | 'VOL'): rank by profit or volume (default 'PNL').
  - time_period ('DAY' | 'WEEK' | 'MONTH' | 'ALL'): window (default 'MONTH').
  - category (string, optional): e.g. OVERALL, POLITICS, SPORTS, CRYPTO, CULTURE, ECONOMICS, TECH, FINANCE.
  - limit (number): top N traders, 1-50 (default 10).
  - response_format ('markdown' | 'json'): default 'markdown'.

Returns: { orderBy, timePeriod, count, entries:[{ rank, wallet, name, pnl, volume }] }.
This is a global ranking (unlike polymarket_get_market_holders, which is per-market).`,
      inputSchema: leaderboardInput,
      outputSchema: leaderboardOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const params: Record<string, string | number> = {
          orderBy: args.order_by,
          timePeriod: args.time_period,
          limit: args.limit,
        };
        if (args.category) params.category = args.category;

        const entries = (await client.getLeaderboard(params)).map(toLeaderboardOutput);
        const structured = {
          orderBy: args.order_by,
          timePeriod: args.time_period,
          count: entries.length,
          entries,
        };

        if (entries.length === 0) {
          return renderResult(args.response_format as ResponseFormat, "No leaderboard entries.", structured);
        }

        const lines = entries.map(
          (e) =>
            `${e.rank}. ${e.name ?? `${e.wallet.slice(0, 6)}…${e.wallet.slice(-4)}`} — PnL ${signedUsd(e.pnl)} · Vol ${compactUsd(e.volume)} (${e.wallet.slice(0, 6)}…${e.wallet.slice(-4)})`,
        );
        const markdown = [
          `# Trader leaderboard — by ${args.order_by} · ${args.time_period} (top ${entries.length})`,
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
