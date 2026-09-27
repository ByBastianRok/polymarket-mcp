import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { brierScore, ece, reliabilityCurve, type Resolved } from "../calibrationMath.js";
import { type CalibrationSnapshot, readCalibration, withCalibrationLock, writeCalibration } from "../calibrationStore.js";
import { normalizeMarket, type PolymarketClient } from "../client.js";
import { renderError, renderResult, round } from "../format.js";
import { calibrationReportInput, calibrationReportOutput, ResponseFormat } from "../schemas.js";

export function registerCalibrationReport(server: McpServer, client: PolymarketClient): void {
  server.registerTool(
    "polymarket_calibration_report",
    {
      title: "Calibration report",
      description: `Score the calibration snapshots: resolve any that have settled since, then compute a reliability curve (predicted vs observed per decile) + Brier score + ECE. Tells you whether the market's prices are honest. Needs elapsed time for markets to resolve, so it's sparse early on.

Args:
  - min_resolved (number, default 1): note if fewer than this have resolved.

Returns: { totalSnapshots, resolvedCount, pendingCount, brier, ece, curve:[{bucket,label,n,predictedMean,observedFreq}] }.`,
      inputSchema: calibrationReportInput,
      outputSchema: calibrationReportOutput,
      // Resolves settled snapshots and writes them back, so it MAY mutate the store.
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (args) => withCalibrationLock(async () => {
      try {
        const file = readCalibration();
        const now = Math.floor(Date.now() / 1000);

        // Resolve pending snapshots, grouped by conditionId (concurrency ≤ 5).
        const byCond = new Map<string, CalibrationSnapshot[]>();
        for (const s of file.snapshots) {
          if (s.resolved || !s.conditionId) continue;
          const arr = byCond.get(s.conditionId);
          if (arr) arr.push(s);
          else byCond.set(s.conditionId, [s]);
        }
        const conds = [...byCond.keys()];
        let mutated = false;
        for (let i = 0; i < conds.length; i += 5) {
          await Promise.all(
            conds.slice(i, i + 5).map(async (cond) => {
              try {
                // Closed markets are omitted by Gamma unless closed=true — required to see settlement.
                const rows = await client.listMarkets({ condition_ids: cond, closed: true, limit: 1 });
                if (rows.length === 0) return;
                const m = normalizeMarket(rows[0]!);
                if (!m.closed) return;
                for (const s of byCond.get(cond)!) {
                  const held = m.outcomes.find((o) => o.outcome.toLowerCase() === s.outcome.toLowerCase());
                  const wp = held?.price ?? null;
                  if (wp === null) continue;
                  if (wp >= 0.99) {
                    s.resolved = true;
                    s.observed = 1;
                    s.resolvedAt = now;
                    mutated = true;
                  } else if (wp <= 0.01) {
                    s.resolved = true;
                    s.observed = 0;
                    s.resolvedAt = now;
                    mutated = true;
                  }
                }
              } catch {
                /* retry next report */
              }
            }),
          );
        }
        if (mutated) writeCalibration(file);

        const resolved: Resolved[] = file.snapshots
          .filter((s) => s.resolved && s.observed !== null)
          .map((s) => ({ prob: s.prob, outcome: s.observed as 0 | 1 }));
        const curve = reliabilityCurve(resolved).map((b) => ({
          ...b,
          predictedMean: round(b.predictedMean, 4),
          observedFreq: round(b.observedFreq, 4),
        }));
        const brier = brierScore(resolved);
        const eceVal = ece(resolved);

        const structured = {
          totalSnapshots: file.snapshots.length,
          resolvedCount: resolved.length,
          pendingCount: file.snapshots.length - resolved.length,
          brier: brier === null ? null : round(brier, 4),
          ece: eceVal === null ? null : round(eceVal, 4),
          curve,
        };

        const lines =
          resolved.length < args.min_resolved
            ? [`Only ${resolved.length} resolved so far (need ${args.min_resolved}). Snapshots accrue as markets resolve — check back later.`]
            : [
                `- **Brier ${structured.brier}** (0.25 = always-50%, lower better) · **ECE ${structured.ece}** (0 = perfectly calibrated)`,
                "",
                "| Bucket | Predicted | Observed | n |",
                "|---|---|---|---|",
                ...curve.map((b) => `| ${b.label} | ${(b.predictedMean * 100).toFixed(1)}% | ${(b.observedFreq * 100).toFixed(1)}% | ${b.n} |`),
              ];

        const md = [
          "# 📊 Calibration report",
          `- ${file.snapshots.length} snapshots · ${resolved.length} resolved · ${structured.pendingCount} pending`,
          "",
          ...lines,
        ].join("\n");
        return renderResult(args.response_format as ResponseFormat, md, structured);
      } catch (error) {
        return renderError(error);
      }
    }),
  );
}
