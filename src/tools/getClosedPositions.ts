import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { PolymarketClient } from "../client.js";
import { pct, renderError, renderResult, round, signedUsd } from "../format.js";
import { closedPositionsInput, closedPositionsOutput, ResponseFormat } from "../schemas.js";
import type { RawClosedPosition } from "../types.js";

export function toClosedPositionOutput(p: RawClosedPosition) {
  return {
    title: p.title ?? "",
    slug: p.slug ?? "",
    outcome: p.outcome ?? "",
    conditionId: p.conditionId ?? "",
    avgPrice: p.avgPrice ?? null,
    totalBought: p.totalBought ?? null,
    realizedPnl: p.realizedPnl ?? null,
    curPrice: p.curPrice ?? null,
  };
}

export function registerGetClosedPositions(server: McpServer, client: PolymarketClient): void {
  server.registerTool(
    "polymarket_get_closed_positions",
    {
      title: "Get Polymarket closed positions",
      description: `Get a wallet's CLOSED (resolved) positions with REALIZED profit/loss — the settled history behind polymarket_get_positions (which shows only open positions).

Args:
  - wallet (string): 0x… address (42 chars).
  - limit (number): max closed positions, 1-100 (default 25).
  - response_format ('markdown' | 'json'): default 'markdown'.

Returns: { wallet, count, totalRealizedPnl, positions:[{ title, slug, outcome, conditionId, avgPrice, totalBought, realizedPnl, curPrice }] }.
An unknown wallet returns 0 positions.`,
      inputSchema: closedPositionsInput,
      outputSchema: closedPositionsOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const positions = (await client.getClosedPositions({ user: args.wallet, limit: args.limit })).map(
          toClosedPositionOutput,
        );
        const totalRealizedPnl = round(
          positions.reduce((s, p) => s + (p.realizedPnl ?? 0), 0),
          2,
        );
        const structured = { wallet: args.wallet, count: positions.length, totalRealizedPnl, positions };

        if (positions.length === 0) {
          return renderResult(
            args.response_format as ResponseFormat,
            `No closed positions for ${args.wallet}.`,
            structured,
          );
        }

        const lines = positions.map(
          (p) =>
            `- ${p.title} — **${p.outcome}**: realized ${signedUsd(p.realizedPnl)} (entry ${p.avgPrice === null ? "n/a" : pct(p.avgPrice)}, settled ${p.curPrice === null ? "n/a" : pct(p.curPrice)})`,
        );
        const markdown = [
          `# Closed positions — ${args.wallet.slice(0, 6)}…${args.wallet.slice(-4)}`,
          "",
          `- Shown: ${positions.length} · Total realized PnL: ${signedUsd(totalRealizedPnl)}`,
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
