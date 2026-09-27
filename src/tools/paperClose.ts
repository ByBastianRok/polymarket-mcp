import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { PolymarketApiError, type PolymarketClient } from "../client.js";
import { isoFromUnix, renderError, renderResult, round, signedUsd } from "../format.js";
import { effectiveExitPrice } from "../paperFees.js";
import { readLedger, summarizeLedger, withLedgerLock, writeLedger } from "../paperStore.js";
import { paperCloseInput, paperCloseOutput, ResponseFormat } from "../schemas.js";

export function registerPaperClose(server: McpServer, client: PolymarketClient): void {
  server.registerTool(
    "polymarket_paper_close",
    {
      title: "Close a SIMULATED (paper) bet early",
      description: `Manually close an OPEN paper bet at the current price (models selling before the market resolves). Fills at the executable BID minus the taker fee. No real money.

Args:
  - id (string): the paper bet id (from polymarket_paper_status).`,
      inputSchema: paperCloseInput,
      outputSchema: paperCloseOutput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => withLedgerLock(async () => {
      try {
        const ledger = readLedger();
        const bet = ledger.bets.find((b) => b.id === args.id);
        if (!bet) throw new PolymarketApiError(404, "", `No paper bet with id '${args.id}'. List them with polymarket_paper_status.`);
        if (bet.status !== "open") throw new PolymarketApiError(400, "", `Bet '${args.id}' is not open (status: ${bet.status}).`);

        // Executable bid = the BUY side of the book (what you receive to sell).
        const bid = await client.getPrice(bet.tokenId, "BUY");
        if (bid === null) throw new PolymarketApiError(0, "/price", "No executable bid to close against.");
        const exit = round(effectiveExitPrice(bid, bet.category), 4);
        const proceeds = round(bet.shares * exit, 2);

        bet.status = "closed";
        bet.exitPrice = exit;
        bet.pnl = round(proceeds - bet.sizeUsdc, 2);
        bet.resolvedAt = Math.floor(Date.now() / 1000);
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
            markPrice: exit,
            value: proceeds,
            pnl: bet.pnl,
            note: bet.note,
          },
          bankroll: summarizeLedger(ledger).bankroll,
        };

        const markdown = [
          "# Paper bet closed (SIMULATED)",
          `- ${bet.outcome} on ${bet.slug} — sold ${round(bet.shares, 2)} shares at bid−fee ${exit.toFixed(3)}`,
          `- Proceeds ${signedUsd(proceeds)} vs $${bet.sizeUsdc} staked → **PnL ${signedUsd(bet.pnl)}**`,
        ].join("\n");

        return renderResult(args.response_format as ResponseFormat, markdown, structured);
      } catch (error) {
        return renderError(error);
      }
    }),
  );
}
