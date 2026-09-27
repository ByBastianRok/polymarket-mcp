import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { basketGrossCost, edgePctOfCost, executableSets, grossEdge, netEdge } from "../arbMath.js";
import { normalizeMarket, type PolymarketClient } from "../client.js";
import { compactUsd, renderError, renderResult, round } from "../format.js";
import { feePerShare } from "../paperFees.js";
import { arbitrageInput, arbitrageOutput, ResponseFormat } from "../schemas.js";
import type { RawEvent } from "../types.js";

interface Candidate {
  type: "binary" | "negRisk_basket";
  eventSlug: string | null;
  title: string;
  legs: { outcome: string; slug: string; tokenId: string }[];
}

export interface ArbResult {
  type: string;
  eventSlug: string | null;
  title: string;
  legs: { outcome: string; slug: string; tokenId: string; bestAsk: number | null }[];
  grossCost: number;
  grossEdge: number;
  grossEdgePct: number;
  netEdge: number;
  netEdgePct: number;
  executable: { sets: number; notionalUsd: number; estNetProfitUsd: number; bottleneckLeg: number } | null;
}

function candidatesFromEvent(ev: RawEvent, maxLegs: number): Candidate[] {
  const out: Candidate[] = [];
  const markets = (ev.markets ?? []).map(normalizeMarket);
  for (const m of markets) {
    const withTok = m.outcomes.filter((o) => o.tokenId);
    if (withTok.length === 2) {
      out.push({
        type: "binary",
        eventSlug: ev.slug ?? null,
        title: m.question || m.slug,
        legs: withTok.map((o) => ({ outcome: o.outcome, slug: m.slug, tokenId: o.tokenId! })),
      });
    }
  }
  if (ev.negRisk && markets.length >= 2 && markets.length <= maxLegs) {
    const legs = markets
      .map((m) => {
        // The winning leg of a negRisk market is its "Yes"; pick by name, not array position
        // (Gamma outcome ordering isn't guaranteed — position could grab "No" and fake an edge).
        const o =
          m.outcomes.find((x) => x.tokenId && x.outcome.toLowerCase() === "yes") ??
          m.outcomes.find((x) => x.tokenId);
        return o ? { outcome: m.question || o.outcome, slug: m.slug, tokenId: o.tokenId! } : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    if (legs.length >= 2 && legs.length === markets.length) {
      out.push({ type: "negRisk_basket", eventSlug: ev.slug ?? null, title: ev.title || ev.slug || "event", legs });
    }
  }
  return out;
}

/** Shared scan used by the tool and by the daily digest. Networked but no local writes. */
export async function scanArbitrage(
  client: PolymarketClient,
  opts: { eventSlug?: string; scanTop?: number; minEdgePct: number; fee: number; maxLegs: number },
): Promise<{ scanned: { events: number; markets: number; tokensPriced: number }; arbs: ArbResult[] }> {
  let events: RawEvent[] = [];
  if (opts.eventSlug) {
    const ev = await client.getEventBySlug(opts.eventSlug);
    if (ev && ev.slug) events = [ev];
  } else if (opts.scanTop) {
    events = await client.listEvents({ limit: opts.scanTop, order: "volume24hr", ascending: false, active: true, closed: false });
  }

  const candidates: Candidate[] = [];
  let marketCount = 0;
  for (const ev of events) {
    marketCount += (ev.markets ?? []).length;
    candidates.push(...candidatesFromEvent(ev, opts.maxLegs));
  }

  const allTokens = [...new Set(candidates.flatMap((c) => c.legs.map((l) => l.tokenId)))];
  const askMap = allTokens.length ? await client.getPricesBatch(allTokens, "SELL") : new Map<string, number | null>();

  const arbs: ArbResult[] = [];
  const flagged: Candidate[] = [];
  for (const c of candidates) {
    const legAsks = c.legs.map((l) => askMap.get(l.tokenId) ?? null);
    if (legAsks.some((a) => a === null)) continue; // a missing/one-sided ask invalidates the basket
    const asks = legAsks as number[];
    const cost = basketGrossCost(asks);
    const nEdge = netEdge(asks, opts.fee);
    const nPct = edgePctOfCost(nEdge, cost);
    if (nPct < opts.minEdgePct) continue;
    flagged.push(c);
    arbs.push({
      type: c.type,
      eventSlug: c.eventSlug,
      title: c.title,
      legs: c.legs.map((l, i) => ({ ...l, bestAsk: round(asks[i]!, 4) })),
      grossCost: round(cost, 4),
      grossEdge: round(grossEdge(asks), 4),
      grossEdgePct: round(edgePctOfCost(grossEdge(asks), cost), 2),
      netEdge: round(nEdge, 4),
      netEdgePct: round(nPct, 2),
      executable: null,
    });
  }

  // Confirm depth + executable size for flagged baskets only.
  for (let k = 0; k < flagged.length; k++) {
    try {
      const books = await client.getBooks(flagged[k]!.legs.map((l) => l.tokenId));
      const ladders = books.map((b) =>
        (b.asks ?? [])
          .map((a) => ({ price: Number(a.price), size: Number(a.size) }))
          .filter((l) => Number.isFinite(l.price) && Number.isFinite(l.size) && l.size > 0)
          .sort((a, b2) => a.price - b2.price),
      );
      const ex = executableSets(ladders, opts.fee);
      arbs[k]!.executable = {
        sets: ex.sets,
        notionalUsd: ex.notionalUsd,
        estNetProfitUsd: ex.netProfitUsd,
        bottleneckLeg: ex.bottleneckLeg,
      };
    } catch {
      /* leave executable null */
    }
  }

  return { scanned: { events: events.length, markets: marketCount, tokensPriced: allTokens.length }, arbs };
}

const CAVEATS =
  "Detection ≠ capture: quotes may be stale/one-sided, you must fill ALL legs at once, fast bots usually clear real gaps within seconds, and executable size is capped by thin depth. Net of fees, before slippage/gas. A negRisk basket is only truly risk-free if its legs are mutually exclusive AND collectively exhaustive.";

export function registerFindArbitrage(server: McpServer, client: PolymarketClient): void {
  server.registerTool(
    "polymarket_find_arbitrage",
    {
      title: "Find Polymarket arbitrage",
      description: `Scan for risk-free pricing gaps: a binary market whose best-ask(YES)+best-ask(NO) < $1, or a negRisk event basket whose Σ best-ask(legs) < $1. Fee-aware (reports gross AND net-of-fee edge) and depth-aware (estimates executable size). This is the one edge a read-only bot can DETECT precisely — but detection is not capture.

Args:
  - event_slug (string, optional) OR scan_top (1-25): scan one event, or sweep the top-N events by 24h volume.
  - min_edge_pct (number, default 0.5): only flag arbs whose NET edge% ≥ this.
  - category ('crypto'|'sports'|'politics'|'macro'|'geopolitics'|'other'): taker-fee assumption (geopolitics free).
  - max_legs (number, default 12): skip baskets larger than this.

Returns: { scanned, feePerShare, category, count, arbs:[{ type, title, legs, grossEdge/Pct, netEdge/Pct, executable:{sets,notionalUsd,estNetProfitUsd,bottleneckLeg} }] }.`,
      inputSchema: arbitrageInput,
      outputSchema: arbitrageOutput,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        if (!args.event_slug && !args.scan_top) {
          throw new Error("Provide either 'event_slug' or 'scan_top'.");
        }
        const fee = feePerShare(args.category);
        const { scanned, arbs } = await scanArbitrage(client, {
          eventSlug: args.event_slug,
          scanTop: args.scan_top,
          minEdgePct: args.min_edge_pct,
          fee,
          maxLegs: args.max_legs,
        });

        const structured = { scanned, feePerShare: fee, category: args.category ?? "other", count: arbs.length, arbs };

        const header = `# Arbitrage scan — ${arbs.length} flagged (${scanned.markets} markets, ${scanned.tokensPriced} tokens priced)`;
        const blocks =
          arbs.length === 0
            ? ["No baskets under $1 net of fees. (This is the normal result — real arbs are rare and fleeting.)"]
            : arbs.map((a) => {
                const legLines = a.legs
                  .map((l) => `   • ${l.outcome} ask ${l.bestAsk === null ? "n/a" : l.bestAsk.toFixed(3)} (${l.slug})`)
                  .join("\n");
                const ex = a.executable;
                const exLine = ex
                  ? `- Executable ≈ ${compactUsd(ex.notionalUsd)} (${round(ex.sets, 0)} sets, est net ${compactUsd(ex.estNetProfitUsd)}${ex.bottleneckLeg >= 0 ? `, bottleneck leg ${ex.bottleneckLeg}` : ""})`
                  : "- Executable: (depth check unavailable)";
                return [
                  `### [${a.type}] ${a.title}`,
                  legLines,
                  `- Σ ask = ${a.grossCost.toFixed(3)} → gross +${a.grossEdgePct}% / **net +${a.netEdgePct}%** after fees`,
                  exLine,
                ].join("\n");
              });
        const markdown = [header, "", ...blocks, "", `⚠️ ${CAVEATS}`].join("\n");
        return renderResult(args.response_format as ResponseFormat, markdown, structured);
      } catch (error) {
        return renderError(error);
      }
    },
  );
}
