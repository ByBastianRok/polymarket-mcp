import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { PolymarketApiError, type PolymarketClient } from "../client.js";
import { renderError, renderResult } from "../format.js";
import { DEFAULT_BANKROLL, emptyLedger, readLedger, withLedgerLock, writeLedger } from "../paperStore.js";
import { paperResetInput, paperResetOutput, ResponseFormat } from "../schemas.js";

export function registerPaperReset(server: McpServer, _client: PolymarketClient): void {
  server.registerTool(
    "polymarket_paper_reset",
    {
      title: "Reset the SIMULATED paper-trading ledger",
      description: `Wipe the local paper-trading ledger and start a fresh virtual bankroll. **Erases every simulated bet, including resolved ones** — realized P&L, ROI, hit rate and Brier all go back to zero. There is no undo.

Requires confirm=true; without it the call is rejected so the ledger can't be wiped by accident. No real money is involved — this only rewrites a local file.

Args:
  - confirm (boolean): must be true to proceed.
  - bankroll (number, optional): new virtual starting bankroll (default ${DEFAULT_BANKROLL}).`,
      inputSchema: paperResetInput,
      outputSchema: paperResetOutput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => withLedgerLock(async () => {
      try {
        if (args.confirm !== true) {
          throw new PolymarketApiError(
            400,
            "",
            "Refusing to reset the paper ledger without confirm=true — this erases every simulated bet and its scoring history.",
          );
        }

        // A corrupt ledger makes readLedger move the file aside and throw; a retry then starts from
        // an empty one, so reset stays usable as the recovery path.
        const deletedCount = readLedger().bets.length;
        const bankroll = args.bankroll ?? DEFAULT_BANKROLL;
        writeLedger(emptyLedger(bankroll));

        const structured = { bankroll, deletedCount };
        const markdown = [
          "# ♻️ Paper ledger reset (SIMULATED — no real money)",
          `- Deleted ${deletedCount} bet${deletedCount === 1 ? "" : "s"} · virtual bankroll set to $${bankroll}`,
          "- Scoring starts from scratch: realized P&L, ROI, hit rate and Brier are all back to zero.",
        ].join("\n");

        return renderResult(args.response_format as ResponseFormat, markdown, structured);
      } catch (error) {
        return renderError(error);
      }
    }),
  );
}
