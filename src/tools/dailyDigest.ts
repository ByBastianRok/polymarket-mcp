import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { brierScore } from "../calibrationMath.js";
import { readCalibration } from "../calibrationStore.js";
import { normalizeMarket, type PolymarketClient } from "../client.js";
import { compactUsd, isoFromUnix, renderError, renderResult, round, signedUsd } from "../format.js";
import { feePerShare } from "../paperFees.js";
import { readLedger, summarizeLedger } from "../paperStore.js";
import { dailyDigestInput, dailyDigestOutput, ResponseFormat } from "../schemas.js";
import { type ArbResult, scanArbitrage } from "./findArbitrage.js";

export function registerDailyDigest(server: McpServer, client: PolymarketClient): void {
  server.registerTool(
    "polymarket_daily_digest",
    {
      title: "Polymarket daily digest",
      description: `A one-shot "morning briefing": your paper-trading status, a small arbitrage scan, the day's top movers, and your calibration status — all in one call. Read-only vs Polymarket (reads the local ledgers). Meant to be run each morning (see the README for scheduling it on Windows).

Args:
  - arb_scan_top (1-15, default 5): top events to scan for arbitrage.
  - movers_limit (1-15, default 5): how many top markets to rank by 24h move.`,
      inputSchema: dailyDigestInput,
      outputSchema: dailyDigestOutput,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        const now = Math.floor(Date.now() / 1000);

        // Paper (local ledger, lightweight — run polymarket_paper_status for full mark-to-market).
        const summary = summarizeLedger(readLedger());
        const paper = {
          openCount: summary.openCount,
          resolvedCount: summary.resolvedCount,
          staked: summary.totalStaked,
          realizedPnl: summary.realizedPnl,
          bankroll: summary.bankroll,
        };

        // Arbitrage scan (reuse the shared helper).
        const arbScan = await scanArbitrage(client, {
          scanTop: args.arb_scan_top,
          minEdgePct: 0.5,
          fee: feePerShare("other"),
          maxLegs: 12,
        }).catch(() => ({ scanned: { events: 0, markets: 0, tokensPriced: 0 }, arbs: [] as ArbResult[] }));
        const arbs = {
          count: arbScan.arbs.length,
          top: arbScan.arbs.slice(0, 3).map((a) => ({ title: a.title, netEdgePct: a.netEdgePct })),
        };

        // Top movers by 24h volume, ranked by 1d price change (Gamma field, best-effort).
        let movers: Array<{ slug: string; question: string; pricePct: number | null; change1d: number | null }> = [];
        try {
          const raw = await client.listMarkets({ limit: 30, order: "volume24hr", ascending: false, active: true, closed: false });
          movers = raw
            .map((rm) => {
              const m = normalizeMarket(rm);
              const chg = Number((rm as { oneDayPriceChange?: unknown }).oneDayPriceChange);
              const p = m.outcomes[0]?.price;
              return {
                slug: m.slug,
                question: m.question,
                pricePct: p == null ? null : round(p * 100, 1),
                change1d: Number.isFinite(chg) ? round(chg, 4) : null,
              };
            })
            .filter((x) => x.change1d !== null && x.change1d !== 0)
            .sort((a, b) => Math.abs(b.change1d!) - Math.abs(a.change1d!))
            .slice(0, args.movers_limit);
        } catch {
          /* movers best-effort */
        }

        // Calibration status (local).
        const cal = readCalibration();
        const calResolved = cal.snapshots
          .filter((s) => s.resolved && s.observed !== null)
          .map((s) => ({ prob: s.prob, outcome: s.observed as 0 | 1 }));
        const calBrier = brierScore(calResolved);
        const calibration = {
          totalSnapshots: cal.snapshots.length,
          resolved: calResolved.length,
          brier: calBrier === null ? null : round(calBrier, 4),
        };

        const structured = { generatedIso: isoFromUnix(now), paper, arbs, movers, calibration };

        const md = [
          `# ☀️ Polymarket daily digest — ${isoFromUnix(now).slice(0, 16).replace("T", " ")}`,
          "",
          "## 📝 Paper trading",
          `- Bankroll ${compactUsd(paper.bankroll)} · Open ${paper.openCount} · Resolved ${paper.resolvedCount} · Realized ${signedUsd(paper.realizedPnl)}`,
          "",
          "## 🔍 Arbitrage",
          arbs.count === 0
            ? "- None flagged (normal — real arbs are rare & fleeting)."
            : `- ${arbs.count} flagged. Top: ${arbs.top.map((a) => `${a.title} (net +${a.netEdgePct}%)`).join(" · ")}`,
          "",
          "## 📈 Top movers (24h)",
          ...(movers.length ? movers.map((m) => `- ${m.pricePct === null ? "n/a" : `${m.pricePct}%`} (Δ ${m.change1d}) — ${m.question}`) : ["- (no move data)"]),
          "",
          "## 📊 Calibration",
          calibration.resolved === 0
            ? `- ${calibration.totalSnapshots} snapshots, none resolved yet.`
            : `- ${calibration.resolved}/${calibration.totalSnapshots} resolved · Brier ${calibration.brier}`,
        ].join("\n");

        return renderResult(args.response_format as ResponseFormat, md, structured);
      } catch (error) {
        return renderError(error);
      }
    },
  );
}
