import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { PolymarketClient } from "../client.js";
import { num, renderError, renderResult, round } from "../format.js";
import { orderbookInput, orderbookOutput, ResponseFormat } from "../schemas.js";

interface Level {
  price: number;
  size: number;
}

function parseLevels(raw: Array<{ price: string; size: string }> | undefined): Level[] {
  return (raw ?? [])
    .map((l) => ({ price: Number(l.price), size: Number(l.size) }))
    .filter((l) => Number.isFinite(l.price) && Number.isFinite(l.size) && l.size > 0);
}

export function registerGetOrderbook(server: McpServer, client: PolymarketClient): void {
  server.registerTool(
    "polymarket_get_orderbook",
    {
      title: "Get Polymarket order book",
      description: `Get the live order book for one market outcome: best bid/ask, spread, mid price, implied probability, and top-of-book depth.

This is where you check whether an edge is real: the implied probability (mid) is the market's estimate, while best ask is what you'd actually pay to buy and best bid what you'd receive to sell. A wide spread or thin depth means the "price" you saw elsewhere may not be executable.

Identify the outcome either by token_id (preferred) OR by slug + outcome.

Args:
  - token_id (string, optional): the ~77-digit CLOB token id for one outcome.
  - slug (string, optional) + outcome (string, optional): e.g. slug + "Yes". Outcome defaults to the first.
  - depth (number): price levels per side to include, 1-50 (default 10).
  - response_format ('markdown' | 'json'): default 'markdown'.

Returns: { tokenId, outcome, slug, question, bestBid, bestAsk, mid, spread, impliedProbabilityPct, spreadPct, totalBidSize, totalAskSize, bids:[{price,size}], asks:[{price,size}], timestamp }.

Errors: "No market found for slug…" (bad slug); an empty side is reported as bestBid/bestAsk = null.`,
      inputSchema: orderbookInput,
      outputSchema: orderbookOutput,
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
        const book = await client.getBook(resolved.tokenId);

        const bids = parseLevels(book.bids).sort((a, b) => b.price - a.price); // best (highest) first
        const asks = parseLevels(book.asks).sort((a, b) => a.price - b.price); // best (lowest) first

        const bestBid = bids[0]?.price ?? null;
        const bestAsk = asks[0]?.price ?? null;
        const spread = bestBid !== null && bestAsk !== null ? round(bestAsk - bestBid, 4) : null;
        const mid = bestBid !== null && bestAsk !== null ? round((bestBid + bestAsk) / 2, 4) : null;
        const spreadPct = spread !== null && mid && mid > 0 ? round((spread / mid) * 100, 2) : null;

        const totalBidSize = round(
          bids.reduce((s, l) => s + l.size, 0),
          2,
        );
        const totalAskSize = round(
          asks.reduce((s, l) => s + l.size, 0),
          2,
        );

        const topBids = bids.slice(0, args.depth).map((l) => ({ price: l.price, size: round(l.size, 2) }));
        const topAsks = asks.slice(0, args.depth).map((l) => ({ price: l.price, size: round(l.size, 2) }));

        const structured = {
          tokenId: resolved.tokenId,
          outcome: resolved.outcome ?? null,
          slug: resolved.market?.slug ?? args.slug ?? null,
          question: resolved.market?.question ?? null,
          bestBid,
          bestAsk,
          mid,
          spread,
          impliedProbabilityPct: mid === null ? null : round(mid * 100, 2),
          spreadPct,
          totalBidSize,
          totalAskSize,
          bids: topBids,
          asks: topAsks,
          timestamp: book.timestamp ? Number(book.timestamp) : null,
        };

        const label = resolved.outcome ? ` (${resolved.outcome})` : "";
        const title = resolved.market?.question
          ? `# Order book — ${resolved.market.question}${label}`
          : `# Order book — token ${resolved.tokenId.slice(0, 10)}…${label}`;

        const bidTable = topBids.length
          ? topBids.map((l) => `  ${l.price.toFixed(3)}  ×  ${num(l.size)}`).join("\n")
          : "  (no bids)";
        const askTable = topAsks.length
          ? topAsks.map((l) => `  ${l.price.toFixed(3)}  ×  ${num(l.size)}`).join("\n")
          : "  (no asks)";

        const markdown = [
          title,
          "",
          `- Best bid: ${bestBid === null ? "n/a" : bestBid.toFixed(3)} · Best ask: ${bestAsk === null ? "n/a" : bestAsk.toFixed(3)}`,
          `- Mid (implied prob): ${mid === null ? "n/a" : `${mid.toFixed(3)} = ${(mid * 100).toFixed(2)}%`}`,
          `- Spread: ${spread === null ? "n/a" : spread.toFixed(3)}${spreadPct === null ? "" : ` (${spreadPct}% of mid)`}`,
          `- Depth (shares): bids ${num(totalBidSize)} · asks ${num(totalAskSize)}`,
          "",
          `Top ${topAsks.length} asks (price × size):`,
          askTable,
          `Top ${topBids.length} bids (price × size):`,
          bidTable,
        ].join("\n");

        return renderResult(args.response_format as ResponseFormat, markdown, structured);
      } catch (error) {
        return renderError(error);
      }
    },
  );
}
