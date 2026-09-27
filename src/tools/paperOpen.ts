import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { PolymarketApiError, type PolymarketClient } from "../client.js";
import { isoFromUnix, renderError, renderResult, round } from "../format.js";
import { effectiveEntryPrice, feePerShare, fullKelly, sharesFor } from "../paperFees.js";
import { nextBetId, type PaperBet, readLedger, summarizeLedger, withLedgerLock, writeLedger } from "../paperStore.js";
import { paperOpenInput, paperOpenOutput, ResponseFormat } from "../schemas.js";

export function registerPaperOpen(server: McpServer, client: PolymarketClient): void {
  server.registerTool(
    "polymarket_paper_open",
    {
      title: "Open a SIMULATED (paper) Polymarket bet",
      description: `Record a SIMULATED bet in the local paper-trading ledger. **No real money, no order is placed** — this only writes a local file to track a hypothesis and score it later.

Fills honestly at the executable ASK plus the category taker fee (Polymarket charges takers since 2026-03-30), so the simulated P&L isn't a fantasy. Prefer slug + outcome so the conditionId is captured for auto-scoring at resolution.

Args:
  - token_id (string, optional) OR slug (string) + outcome (string).
  - size_usdc (number): simulated stake (virtual money).
  - p_estimate (number 0-1, optional): your probability for this outcome (for Brier scoring + the Kelly hint).
  - category ('crypto'|'sports'|'politics'|'macro'|'geopolitics'|'other'): taker-fee bucket.
  - note (string, optional): the hypothesis you're testing.

Returns: the recorded bet + a fractional-Kelly sizing hint (full & half) + the virtual bankroll.`,
      inputSchema: paperOpenInput,
      outputSchema: paperOpenOutput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => withLedgerLock(async () => {
      try {
        const resolved = await client.resolveToken({ tokenId: args.token_id, slug: args.slug, outcome: args.outcome });
        // Executable ask = the SELL side of the book (what you pay to buy).
        const ask = await client.getPrice(resolved.tokenId, "SELL");
        if (ask === null || ask <= 0) {
          throw new PolymarketApiError(0, "/price", "No executable ask price for this outcome — can't open a paper bet.");
        }
        // Market implied prob at entry (mid, no fee) — the fair baseline for the market Brier later.
        const entryMid = await client.getMidpoint(resolved.tokenId).catch(() => null);
        const category = args.category ?? "other";
        const entryPrice = round(effectiveEntryPrice(ask, category), 4);
        const shares = round(sharesFor(args.size_usdc, entryPrice), 4);
        const now = Math.floor(Date.now() / 1000);

        const ledger = readLedger();
        // Don't let the lab stake money the virtual bankroll doesn't have — an "edge" measured on
        // impossible sizing isn't a real edge. Uses the pure summarizer (no nested store call).
        const { availableBankroll, bankroll, openStaked } = summarizeLedger(ledger);
        if (args.size_usdc > availableBankroll) {
          throw new PolymarketApiError(
            400,
            "",
            `Stake $${args.size_usdc} exceeds the available virtual bankroll $${availableBankroll} ` +
              `(bankroll $${bankroll} − $${openStaked} already committed to open bets). ` +
              `Close or delete an open bet, or raise the bankroll with polymarket_paper_reset.`,
          );
        }

        const bet: PaperBet = {
          id: nextBetId(ledger, now),
          openedAt: now,
          slug: resolved.market?.slug ?? args.slug ?? "",
          conditionId: resolved.market?.conditionId ?? "",
          tokenId: resolved.tokenId,
          outcome: resolved.outcome ?? args.outcome ?? "",
          category,
          sizeUsdc: args.size_usdc,
          entryPrice,
          entryMarketProb: entryMid,
          shares,
          pEstimate: args.p_estimate ?? null,
          status: "open",
          exitPrice: null,
          resolvedAt: null,
          pnl: null,
          note: args.note ?? null,
        };
        ledger.bets.push(bet);
        writeLedger(ledger);

        const kellyFull = args.p_estimate === undefined ? null : round(fullKelly(args.p_estimate, ask), 4);
        const kellyHalf = kellyFull === null ? null : round(kellyFull / 2, 4);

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
            markPrice: null as number | null,
            value: null as number | null,
            pnl: null as number | null,
            note: bet.note,
          },
          kellyFull,
          kellyHalf,
          bankroll: ledger.bankroll,
        };

        const feeNote = `${(feePerShare(category) * 100).toFixed(2)}¢/share fee`;
        const kellyLine =
          kellyFull === null
            ? "- (no p_estimate → no Kelly hint)"
            : kellyFull === 0
              ? "- Kelly: no edge at your estimate (p ≤ ask) → Kelly says bet 0"
              : `- Kelly hint: full ${(kellyFull * 100).toFixed(1)}% of bankroll → **use ¼–½** (half ≈ $${round((kellyHalf ?? 0) * ledger.bankroll, 2)})`;

        const markdown = [
          "# 📝 Paper bet opened (SIMULATED — no real money)",
          "",
          `- **${bet.outcome}** on ${bet.slug || `${bet.tokenId.slice(0, 10)}…`}`,
          `- Filled at ask ${ask.toFixed(3)} + ${feeNote} → entry **${entryPrice.toFixed(3)}**/share · ${round(shares, 2)} shares for $${bet.sizeUsdc}`,
          bet.pEstimate === null ? "- (no probability estimate recorded)" : `- Your estimate: ${(bet.pEstimate * 100).toFixed(1)}%`,
          kellyLine,
          bet.note ? `- Note: ${bet.note}` : "",
          `- id: \`${bet.id}\` · track it with polymarket_paper_status`,
        ]
          .filter(Boolean)
          .join("\n");

        return renderResult(args.response_format as ResponseFormat, markdown, structured);
      } catch (error) {
        return renderError(error);
      }
    }),
  );
}
