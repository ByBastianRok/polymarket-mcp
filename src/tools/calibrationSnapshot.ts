import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { bucketIndex, bucketLabel, BUCKET_COUNT } from "../calibrationMath.js";
import { nextSnapId, readCalibration, withCalibrationLock, writeCalibration } from "../calibrationStore.js";
import { normalizeMarket, type PolymarketClient } from "../client.js";
import { renderError, renderResult } from "../format.js";
import { calibrationSnapshotInput, calibrationSnapshotOutput, ResponseFormat } from "../schemas.js";
import type { RawMarket } from "../types.js";

export function registerCalibrationSnapshot(server: McpServer, client: PolymarketClient): void {
  server.registerTool(
    "polymarket_calibration_snapshot",
    {
      title: "Snapshot markets for calibration",
      description: `Record a SNAPSHOT of current open markets' implied probabilities (one per outcome) into a local file, so that when they resolve, polymarket_calibration_report can measure whether the market is well-calibrated (do 30% markets resolve Yes ~30% of the time?). Forward-only. Writes a local file; no real money.

Args:
  - query (string, optional): snapshot markets about a keyword; omit for top markets by volume.
  - limit (1-50, default 25), min_volume (default 0, filters dead markets).

Returns: { recorded, skipped, totalSnapshots, byBucket }. Re-running the same day won't double-count.`,
      inputSchema: calibrationSnapshotInput,
      outputSchema: calibrationSnapshotOutput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (args) => withCalibrationLock(async () => {
      try {
        let raw: RawMarket[];
        if (args.query) {
          const s = await client.searchPublic(args.query, args.limit);
          raw = (s.events ?? []).flatMap((e) => e.markets ?? []);
        } else {
          raw = await client.listMarkets({ limit: args.limit, order: "volumeNum", ascending: false, active: true, closed: false });
        }

        const file = readCalibration();
        const now = Math.floor(Date.now() / 1000);
        const today = new Date(now * 1000).toISOString().slice(0, 10);
        const existing = new Set(file.snapshots.map((s) => `${s.tokenId}|${new Date(s.snappedAt * 1000).toISOString().slice(0, 10)}`));
        const seenSlug = new Set<string>();
        let recorded = 0;
        let skipped = 0;

        for (const rm of raw) {
          if (recorded >= args.limit * 2) break;
          const m = normalizeMarket(rm);
          if (!m.slug || seenSlug.has(m.slug)) continue;
          seenSlug.add(m.slug);
          if (m.closed || (m.volume ?? 0) < args.min_volume) {
            skipped++;
            continue;
          }
          for (const o of m.outcomes) {
            if (!o.tokenId || o.price === null) continue;
            const key = `${o.tokenId}|${today}`;
            if (existing.has(key)) {
              skipped++;
              continue;
            }
            existing.add(key);
            file.snapshots.push({
              id: nextSnapId(file, now),
              snappedAt: now,
              conditionId: m.conditionId,
              tokenId: o.tokenId,
              outcome: o.outcome,
              slug: m.slug,
              question: m.question,
              prob: o.price,
              bucket: bucketIndex(o.price),
              resolved: false,
              observed: null,
              resolvedAt: null,
            });
            recorded++;
          }
        }
        writeCalibration(file);

        const counts = new Array(BUCKET_COUNT).fill(0) as number[];
        for (const s of file.snapshots) counts[s.bucket] = (counts[s.bucket] ?? 0) + 1;
        const byBucket = counts.map((c, i) => ({ bucket: i, label: bucketLabel(i), count: c })).filter((b) => b.count > 0);
        const structured = { recorded, skipped, totalSnapshots: file.snapshots.length, byBucket };

        const md = [
          "# 📸 Calibration snapshot",
          `- Recorded ${recorded} new outcome-snapshots (skipped ${skipped}); total in store: ${file.snapshots.length}`,
          "- Forward-only — resolutions are scored later by polymarket_calibration_report.",
          "",
          ...byBucket.map((b) => `  ${b.label}: ${b.count}`),
        ].join("\n");
        return renderResult(args.response_format as ResponseFormat, md, structured);
      } catch (error) {
        return renderError(error);
      }
    }),
  );
}
