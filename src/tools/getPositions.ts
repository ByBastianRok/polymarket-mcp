import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { PolymarketClient } from "../client.js";
import { compactUsd, dateOnly, pct, renderError, renderResult, round, signedUsd } from "../format.js";
import { positionsInput, positionsOutput, ResponseFormat } from "../schemas.js";
import type { RawValue } from "../types.js";

export function registerGetPositions(server: McpServer, client: PolymarketClient): void {
  server.registerTool(
    "polymarket_get_positions",
    {
      title: "Get Polymarket wallet positions",
      description: `Get the open positions and P&L for a public wallet address ("how is this wallet doing").

Returns each position's entry price, current price, current value and profit/loss, plus the wallet's total portfolio value. Read-only and public — anyone's positions are visible by address.

Args:
  - wallet (string): 0x… address (42 chars). The on-chain proxy wallet, not a username.
  - limit (number): max positions, 1-100 (default 25).
  - min_value (number): hide positions worth less than this USD (default 1, filters dust).
  - redeemable_only (boolean): only resolved positions ready to redeem (default false).
  - response_format ('markdown' | 'json'): default 'markdown'.

Returns: { wallet, portfolioValue, openPositions, totalCurrentValue, totalCashPnl, positions:[{ title, slug, outcome, conditionId, tokenId, size, avgPrice, curPrice, initialValue, currentValue, cashPnl, percentPnl, realizedPnl, redeemable, endDate }] }.

Errors: an invalid address is rejected before any request; an unknown wallet returns 0 positions.`,
      inputSchema: positionsInput,
      outputSchema: positionsOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const [rawPositions, valueRows] = await Promise.all([
          client.getPositions({
            user: args.wallet,
            limit: args.limit,
            sortBy: "CURRENT",
            sortDirection: "DESC",
          }),
          client.getValue(args.wallet).catch(() => [] as RawValue[]),
        ]);

        let filtered = rawPositions;
        if (args.redeemable_only) filtered = filtered.filter((p) => p.redeemable === true);
        filtered = filtered.filter((p) => (p.currentValue ?? 0) >= args.min_value);

        const positions = filtered.map((p) => ({
          title: p.title ?? "",
          slug: p.slug ?? "",
          outcome: p.outcome ?? "",
          conditionId: p.conditionId ?? "",
          tokenId: p.asset ?? "",
          size: p.size ?? null,
          avgPrice: p.avgPrice ?? null,
          curPrice: p.curPrice ?? null,
          initialValue: p.initialValue ?? null,
          currentValue: p.currentValue ?? null,
          cashPnl: p.cashPnl ?? null,
          percentPnl: p.percentPnl ?? null,
          realizedPnl: p.realizedPnl ?? null,
          redeemable: p.redeemable ?? false,
          endDate: p.endDate ?? null,
        }));

        const totalCurrentValue = round(
          positions.reduce((s, p) => s + (p.currentValue ?? 0), 0),
          2,
        );
        const totalCashPnl = round(
          positions.reduce((s, p) => s + (p.cashPnl ?? 0), 0),
          2,
        );
        const portfolioValue = valueRows[0]?.value ?? null;

        const structured = {
          wallet: args.wallet,
          portfolioValue,
          openPositions: positions.length,
          totalCurrentValue,
          totalCashPnl,
          positions,
        };

        if (positions.length === 0) {
          return renderResult(
            args.response_format as ResponseFormat,
            `No positions ≥ $${args.min_value} for ${args.wallet}.`,
            structured,
          );
        }

        const lines = positions.map((p) => {
          const pnl = `${signedUsd(p.cashPnl)}${p.percentPnl === null ? "" : ` / ${p.percentPnl > 0 ? "+" : ""}${round(p.percentPnl, 1)}%`}`;
          const redeem = p.redeemable ? " · redeemable" : "";
          return `- ${p.title} — **${p.outcome}**: ${compactUsd(p.currentValue)} (entry ${p.avgPrice === null ? "n/a" : pct(p.avgPrice)}, now ${p.curPrice === null ? "n/a" : pct(p.curPrice)}) · PnL ${pnl}${redeem}`;
        });

        const markdown = [
          `# Positions for ${args.wallet.slice(0, 6)}…${args.wallet.slice(-4)}`,
          "",
          `- Portfolio value: ${compactUsd(portfolioValue)} · Open positions shown: ${positions.length}`,
          `- Shown value: ${compactUsd(totalCurrentValue)} · Shown unrealized PnL: ${signedUsd(totalCashPnl)}`,
          `- Closes range shown up to: ${dateOnly(positions[0]?.endDate)}`,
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
