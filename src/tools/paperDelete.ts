import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { PolymarketApiError, type PolymarketClient } from "../client.js";
import { isoFromUnix, renderError, renderResult, signedUsd } from "../format.js";
import { readLedger, summarizeLedger, withLedgerLock, writeLedger } from "../paperStore.js";
import { paperDeleteInput, paperDeleteOutput, ResponseFormat } from "../schemas.js";

export function registerPaperDelete(server: McpServer, _client: PolymarketClient): void {
  server.registerTool(
    "polymarket_paper_delete",
    {
      title: "Delete a SIMULATED (paper) bet",
      description: `Permanently remove one bet from the local paper-trading ledger. Works on any status (open, won, lost, closed).

**This rewrites simulated history** — a deleted resolved bet stops counting towards realized P&L, ROI, hit rate and Brier, so your track record will change. To stop tracking a bet while keeping an honest record, use polymarket_paper_close instead. No real money is involved either way.

Args:
  - id (string): the paper bet id (from polymarket_paper_status).`,
      inputSchema: paperDeleteInput,
      outputSchema: paperDeleteOutput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => withLedgerLock(async () => {
      try {
        const ledger = readLedger();
        const idx = ledger.bets.findIndex((b) => b.id === args.id);
        if (idx === -1) throw new PolymarketApiError(404, "", `No paper bet with id '${args.id}'. List them with polymarket_paper_status.`);

        const [bet] = ledger.bets.splice(idx, 1);
        if (!bet) throw new PolymarketApiError(404, "", `No paper bet with id '${args.id}'.`);
        writeLedger(ledger);

        const structured = {
          bet: {
            id: bet.id,
            slug: bet.slug,
            outcome: bet.outcome,
            conditionId: bet.conditionId,
            tokenId: bet.tokenId,
            category: bet.category,
            sizeUsdc: bet.sizeUsdc,
            entryPrice: bet.entryPrice,
            shares: bet.shares,
            pEstimate: bet.pEstimate,
            status: bet.status,
            openedIso: isoFromUnix(bet.openedAt),
            markPrice: bet.exitPrice,
            value: null as number | null,
            pnl: bet.pnl,
            note: bet.note,
          },
          bankroll: summarizeLedger(ledger).bankroll,
        };

        const markdown = [
          "# 🗑️ Paper bet deleted (SIMULATED)",
          `- Removed [${bet.status}] ${bet.outcome} on ${bet.slug || bet.tokenId.slice(0, 10)} · $${bet.sizeUsdc} staked${bet.pnl === null ? "" : ` · PnL ${signedUsd(bet.pnl)}`}`,
          `- Virtual bankroll is now $${structured.bankroll} (history rewritten — totals no longer include this bet)`,
        ].join("\n");

        return renderResult(args.response_format as ResponseFormat, markdown, structured);
      } catch (error) {
        return renderError(error);
      }
    }),
  );
}
