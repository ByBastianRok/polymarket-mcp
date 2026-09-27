import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { normalizeMarket, type PolymarketClient } from "../client.js";
import { compactUsd, isoFromUnix, renderError, renderResult, round, signedUsd } from "../format.js";
import { brier, effectiveExitPrice, feePerShare } from "../paperFees.js";
import { readLedger, summarizeLedger, withLedgerLock, writeLedger } from "../paperStore.js";
import { paperStatusInput, paperStatusOutput, ResponseFormat } from "../schemas.js";

export function registerPaperStatus(server: McpServer, client: PolymarketClient): void {
  server.registerTool(
    "polymarket_paper_status",
    {
      title: "Paper-trading status & scoring",
      description: `Show the SIMULATED paper-trading ledger: open bets marked-to-market, resolved bets scored automatically (a resolved market pays the winning outcome $1), and totals — realized/unrealized P&L net of fees, ROI, hit rate, and Brier scores (yours vs the market's implied probability at entry) on your probability estimates. No real money anywhere.

Args:
  - response_format ('markdown' | 'json'): default 'markdown'.`,
      inputSchema: paperStatusInput,
      outputSchema: paperStatusOutput,
      annotations: {
        // Auto-resolves settled bets and marks-to-market, so it MAY write the ledger.
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => withLedgerLock(async () => {
      try {
        const ledger = readLedger();
        const now = Math.floor(Date.now() / 1000);
        let mutated = false;

        // 1) Score any open bet whose market has now resolved (winning outcome ≈ $1).
        for (const bet of ledger.bets) {
          if (bet.status !== "open" || !bet.conditionId) continue;
          try {
            // A market only settles once CLOSED — and Gamma omits closed markets unless closed=true.
            // (Without it, condition_ids/slug both return [] for resolved markets → nothing ever scored.)
            const rows = await client.listMarkets({ condition_ids: bet.conditionId, closed: true, limit: 1 });
            if (rows.length === 0) continue;
            const m = normalizeMarket(rows[0]!);
            if (!m.closed) continue;
            const held = m.outcomes.find((o) => o.outcome.toLowerCase() === bet.outcome.toLowerCase());
            const wp = held?.price ?? null;
            if (wp === null) continue;
            if (wp >= 0.99) {
              bet.status = "won";
              bet.pnl = round(bet.shares * 1 - bet.sizeUsdc, 2);
            } else if (wp <= 0.01) {
              bet.status = "lost";
              bet.pnl = round(-bet.sizeUsdc, 2);
            } else {
              continue;
            }
            bet.resolvedAt = now;
            mutated = true;
          } catch {
            /* leave open; retry on the next status call */
          }
        }

        // 2) Build the view: mark open bets to market (mid), tally totals + Brier.
        const view: Array<Record<string, unknown>> = [];
        let unrealizedPnl = 0;
        let ourSq = 0;
        let mktSq = 0;
        let scored = 0;

        for (const bet of ledger.bets) {
          let markPrice: number | null = null;
          let value: number | null = null;

          if (bet.status === "open") {
            // Mark to the HONEST exit: what you'd net selling now = bid − taker fee (not the mid).
            const bid = await client.getPrice(bet.tokenId, "BUY").catch(() => null);
            if (bid !== null) {
              markPrice = round(effectiveExitPrice(bid, bet.category), 4);
              value = round(bet.shares * markPrice, 2);
              unrealizedPnl += value - bet.sizeUsdc;
            }
          } else {
            if (bet.status === "won") {
              markPrice = 1;
              value = round(bet.shares, 2);
            } else if (bet.status === "lost") {
              markPrice = 0;
              value = 0;
            } else if (bet.status === "closed") {
              markPrice = bet.exitPrice;
              value = round((bet.exitPrice ?? 0) * bet.shares, 2);
            }
            // Brier on resolved bets with an estimate: our estimate vs the market's entry price.
            if ((bet.status === "won" || bet.status === "lost") && bet.pEstimate !== null) {
              const o: 0 | 1 = bet.status === "won" ? 1 : 0;
              ourSq += brier(bet.pEstimate, o);
              // Market baseline = its implied prob at entry (mid), NOT the fee-loaded ask price.
              const mktProb = bet.entryMarketProb ?? Math.max(0, Math.min(1, bet.entryPrice - feePerShare(bet.category)));
              mktSq += brier(mktProb, o);
              scored++;
            }
          }

          view.push({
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
            markPrice,
            value,
            pnl: bet.pnl,
            note: bet.note,
          });
        }
        if (mutated) writeLedger(ledger);

        // Totals come from the shared summarizer — called AFTER the resolution loop above so the
        // freshly-settled bets are counted. Brier/unrealized stay local (they need live prices).
        const summary = summarizeLedger(ledger);
        unrealizedPnl = round(unrealizedPnl, 2);
        const ourBrier = scored > 0 ? round(ourSq / scored, 4) : null;
        const marketBrier = scored > 0 ? round(mktSq / scored, 4) : null;

        const structured = {
          bankroll: summary.bankroll,
          openCount: summary.openCount,
          resolvedCount: summary.resolvedCount,
          totalStaked: summary.totalStaked,
          realizedPnl: summary.realizedPnl,
          unrealizedPnl,
          roiPct: summary.roiPct,
          hitRate: summary.hitRate,
          ourBrier,
          marketBrier,
          bets: view,
        };

        const lines = view.map((b) => {
          const mp = b.markPrice === null ? "n/a" : Number(b.markPrice).toFixed(3);
          const pnl =
            b.pnl === null
              ? b.value === null
                ? ""
                : ` · MTM ${signedUsd(Number(b.value) - Number(b.sizeUsdc))}`
              : ` · PnL ${signedUsd(Number(b.pnl))}`;
          return `- [${b.status}] ${b.outcome} @ ${Number(b.entryPrice).toFixed(3)} (now ${mp}) · $${b.sizeUsdc}${pnl} — ${b.slug} \`${b.id}\``;
        });

        const brierLine =
          ourBrier === null
            ? "- Brier: n/a until bets resolve"
            : `- **Brier: you ${ourBrier} vs market ${marketBrier}** ${ourBrier < (marketBrier ?? 1) ? "→ your reads beat the price 🎯" : "→ the market beat your reads"}`;

        const markdown = [
          "# 🧪 Paper-trading ledger (SIMULATED — no real money)",
          "",
          `- Virtual bankroll: ${compactUsd(structured.bankroll)} (start $${ledger.bankroll}) · Open: ${summary.openCount} · Resolved: ${structured.resolvedCount}`,
          `- Staked: ${compactUsd(summary.totalStaked)} · Realized PnL: ${signedUsd(summary.realizedPnl)}${summary.roiPct === null ? "" : ` (${summary.roiPct}% ROI)`} · Unrealized: ${signedUsd(unrealizedPnl)}`,
          summary.hitRate === null ? "- Hit rate: n/a (nothing resolved yet)" : `- Hit rate: ${summary.hitRate}% (${summary.won}W / ${summary.lost}L)`,
          brierLine,
          "",
          ...(lines.length ? lines : ["(no paper bets yet — open one with polymarket_paper_open)"]),
        ].join("\n");

        return renderResult(args.response_format as ResponseFormat, markdown, structured);
      } catch (error) {
        return renderError(error);
      }
    }),
  );
}
