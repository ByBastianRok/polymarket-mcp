import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { PolymarketClient } from "../client.js";
import { renderError, renderResult, round } from "../format.js";
import { quoteInput, quoteOutput, ResponseFormat } from "../schemas.js";

export function registerGetQuote(server: McpServer, client: PolymarketClient): void {
  server.registerTool(
    "polymarket_get_quote",
    {
      title: "Get a quick Polymarket quote",
      description: `Get a lightweight live quote for one market outcome — midpoint, best buy/sell price, spread and last trade — WITHOUT pulling the full order book.

Faster than polymarket_get_orderbook when you just want "what's this worth right now". Identify the outcome by token_id (preferred) OR slug + outcome.

Args:
  - token_id (string, optional): the ~77-digit CLOB token id.
  - slug (string, optional) + outcome (string, optional): e.g. slug + "Yes". Outcome defaults to the first.
  - response_format ('markdown' | 'json'): default 'markdown'.

Returns: { tokenId, outcome, slug, question, midpoint, buyPrice, sellPrice, spread, spreadPct, impliedProbabilityPct, lastTradePrice, lastTradeSide }.
Prices are 0-1 (midpoint ≈ implied probability; buyPrice is what you'd pay, sellPrice what you'd receive). Any value the book can't provide is null. For full depth, use polymarket_get_orderbook.`,
      inputSchema: quoteInput,
      outputSchema: quoteOutput,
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

        // Fetch each datum independently; tolerate a missing one (null) rather than fail the whole quote.
        // Polymarket's /price keys off the BOOK side: side=SELL is the best ask (what you PAY to buy),
        // side=BUY is the best bid (what you RECEIVE to sell) — so buyPrice=ask, sellPrice=bid.
        const [midpoint, buyPrice, sellPrice, spread, last] = await Promise.all([
          client.getMidpoint(resolved.tokenId).catch(() => null),
          client.getPrice(resolved.tokenId, "SELL").catch(() => null), // best ask = buyPrice
          client.getPrice(resolved.tokenId, "BUY").catch(() => null), // best bid = sellPrice
          client.getSpread(resolved.tokenId).catch(() => null),
          client.getLastTradePrice(resolved.tokenId).catch(() => null),
        ]);

        const spreadPct = spread !== null && midpoint && midpoint > 0 ? round((spread / midpoint) * 100, 2) : null;

        const structured = {
          tokenId: resolved.tokenId,
          outcome: resolved.outcome ?? null,
          slug: resolved.market?.slug ?? args.slug ?? null,
          question: resolved.market?.question ?? null,
          midpoint,
          buyPrice,
          sellPrice,
          spread,
          spreadPct,
          impliedProbabilityPct: midpoint === null ? null : round(midpoint * 100, 2),
          lastTradePrice: last?.price ?? null,
          lastTradeSide: last?.side ?? null,
        };

        const label = resolved.outcome ? ` (${resolved.outcome})` : "";
        const title = resolved.market?.question
          ? `# Quote — ${resolved.market.question}${label}`
          : `# Quote — token ${resolved.tokenId.slice(0, 10)}…${label}`;

        const markdown = [
          title,
          "",
          `- Midpoint (implied prob): ${midpoint === null ? "n/a" : `${midpoint.toFixed(3)} = ${(midpoint * 100).toFixed(2)}%`}`,
          `- Buy: ${buyPrice === null ? "n/a" : buyPrice.toFixed(3)} · Sell: ${sellPrice === null ? "n/a" : sellPrice.toFixed(3)}`,
          `- Spread: ${spread === null ? "n/a" : spread.toFixed(3)}${spreadPct === null ? "" : ` (${spreadPct}% of mid)`}`,
          `- Last trade: ${last?.price == null ? "n/a" : `${last.price.toFixed(3)}${last.side ? ` (${last.side})` : ""}`}`,
        ].join("\n");

        return renderResult(args.response_format as ResponseFormat, markdown, structured);
      } catch (error) {
        return renderError(error);
      }
    },
  );
}
