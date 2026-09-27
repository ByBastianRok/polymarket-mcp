import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { PolymarketClient } from "../client.js";
import { isoFromUnix, renderError, renderResult, round } from "../format.js";
import { priceHistoryInput, priceHistoryOutput, ResponseFormat } from "../schemas.js";

interface Point {
  t: number;
  p: number;
}

/**
 * The CLOB prices-history endpoint enforces a minimum `fidelity` (minutes between
 * points) per interval — e.g. it rejects a '1w' request with no/too-small fidelity
 * ("minimum 'fidelity' for '1w' range is 5"). We default to a comfortable value per
 * interval so the tool works without the caller having to know these limits.
 */
const DEFAULT_FIDELITY: Record<string, number> = {
  "1h": 1,
  "6h": 5,
  "1d": 10,
  "1w": 30,
  "1m": 60,
  max: 240,
};

/** Evenly downsample a series to at most `max` points, always keeping the last. */
function downsample(points: Point[], max: number): { sampled: Point[]; truncated: boolean } {
  if (points.length <= max) return { sampled: points, truncated: false };
  const step = Math.ceil(points.length / max);
  const sampled: Point[] = [];
  for (let i = 0; i < points.length; i += step) sampled.push(points[i]!);
  const last = points[points.length - 1]!;
  if (sampled[sampled.length - 1]!.t !== last.t) sampled.push(last);
  return { sampled, truncated: true };
}

export function registerGetPriceHistory(server: McpServer, client: PolymarketClient): void {
  server.registerTool(
    "polymarket_get_price_history",
    {
      title: "Get Polymarket price history",
      description: `Get the historical price (implied probability over time) for one market outcome, plus summary stats.

Use this to see how a market moved and where you might have entered or exited. Identify the outcome by token_id (preferred) OR slug + outcome.

Args:
  - token_id (string, optional): the ~77-digit CLOB token id.
  - slug (string, optional) + outcome (string, optional): e.g. slug + "Yes".
  - interval ('1h'|'6h'|'1d'|'1w'|'1m'|'max'): look-back window (default '1w').
  - fidelity (number, optional): minutes between points.
  - max_points (number): downsample to at most this many points (default 150).
  - response_format ('markdown' | 'json'): default 'markdown'.

Returns: { tokenId, outcome, interval, count, truncated, summary:{first,last,min,max,changeAbs,changePct,from,to}, points:[{t, iso, p}] }.
Prices are 0-1 (probability). 'count' is the number of returned points; 'truncated' indicates downsampling.`,
      inputSchema: priceHistoryInput,
      outputSchema: priceHistoryOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const resolved = await client.resolveToken({
          tokenId: args.token_id,
          slug: args.slug,
          outcome: args.outcome,
        });

        const fidelity = args.fidelity ?? DEFAULT_FIDELITY[args.interval] ?? 60;
        const res = await client.getPricesHistory({
          market: resolved.tokenId,
          interval: args.interval,
          fidelity,
        });

        const all: Point[] = (res.history ?? []).filter(
          (h) => Number.isFinite(h.t) && Number.isFinite(h.p),
        );

        if (all.length === 0) {
          const structured = {
            tokenId: resolved.tokenId,
            outcome: resolved.outcome ?? null,
            interval: args.interval,
            count: 0,
            summary: {
              first: null,
              last: null,
              min: null,
              max: null,
              changeAbs: null,
              changePct: null,
              from: null,
              to: null,
            },
            points: [],
            truncated: false,
          };
          return renderResult(
            args.response_format as ResponseFormat,
            `No price history for this outcome over '${args.interval}'.`,
            structured,
          );
        }

        const prices = all.map((h) => h.p);
        const first = all[0]!.p;
        const last = all[all.length - 1]!.p;
        const min = Math.min(...prices);
        const max = Math.max(...prices);
        const changeAbs = round(last - first, 4);
        const changePct = first > 0 ? round(((last - first) / first) * 100, 2) : null;

        const { sampled, truncated } = downsample(all, args.max_points);
        const points = sampled.map((h) => ({ t: h.t, iso: isoFromUnix(h.t), p: round(h.p, 4) }));

        const structured = {
          tokenId: resolved.tokenId,
          outcome: resolved.outcome ?? null,
          interval: args.interval,
          count: points.length,
          summary: {
            first: round(first, 4),
            last: round(last, 4),
            min: round(min, 4),
            max: round(max, 4),
            changeAbs,
            changePct,
            from: isoFromUnix(all[0]!.t),
            to: isoFromUnix(all[all.length - 1]!.t),
          },
          points,
          truncated,
        };

        // A compact ~12-point trajectory for the markdown view.
        const glimpseStep = Math.max(1, Math.floor(points.length / 12));
        const glimpse: string[] = [];
        for (let i = 0; i < points.length; i += glimpseStep) {
          const pt = points[i]!;
          glimpse.push(`  ${pt.iso.slice(0, 16).replace("T", " ")}  ${(pt.p * 100).toFixed(1)}%`);
        }

        const arrow = changeAbs > 0 ? "▲" : changeAbs < 0 ? "▼" : "→";
        const markdown = [
          `# Price history${resolved.outcome ? ` (${resolved.outcome})` : ""} — ${args.interval}`,
          "",
          `- Now: ${(last * 100).toFixed(1)}% · Start: ${(first * 100).toFixed(1)}% · ${arrow} ${changeAbs > 0 ? "+" : ""}${(changeAbs * 100).toFixed(1)} pts${changePct === null ? "" : ` (${changePct}%)`}`,
          `- Range: ${(min * 100).toFixed(1)}% – ${(max * 100).toFixed(1)}%`,
          `- Window: ${structured.summary.from.slice(0, 10)} → ${structured.summary.to.slice(0, 10)} · ${all.length} raw pts${truncated ? `, downsampled to ${points.length}` : ""}`,
          "",
          "Trajectory (time · implied prob):",
          ...glimpse,
        ].join("\n");

        return renderResult(args.response_format as ResponseFormat, markdown, structured);
      } catch (error) {
        return renderError(error);
      }
    },
  );
}
