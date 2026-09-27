import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { PolymarketApiError, type PolymarketClient } from "../client.js";
import { compactUsd, isoFromUnix, num, renderError, renderResult } from "../format.js";
import { ResponseFormat, tradesInput, tradesOutput } from "../schemas.js";
import type { RawTrade } from "../types.js";

export function toTradeOutput(t: RawTrade) {
  const price = t.price ?? null;
  const size = t.size ?? null;
  const usdcSize = price !== null && size !== null ? Math.round(price * size * 100) / 100 : null;
  return {
    wallet: t.proxyWallet ?? "",
    name: t.name || t.pseudonym || null,
    side: t.side ?? "",
    outcome: t.outcome ?? "",
    price,
    size,
    usdcSize,
    timestamp: t.timestamp ?? null,
    iso: t.timestamp ? isoFromUnix(t.timestamp) : null,
    conditionId: t.conditionId ?? "",
    title: t.title ?? "",
    slug: t.slug ?? "",
    transactionHash: t.transactionHash ?? null,
  };
}

export function registerGetTrades(server: McpServer, client: PolymarketClient): void {
  server.registerTool(
    "polymarket_get_trades",
    {
      title: "Get Polymarket trades",
      description: `Get recent trades — either a MARKET's tape (who traded, at what price) or a WALLET's trade history.

Provide market (a conditionId) for the market tape, OR wallet for that address's trades.

Args:
  - market (string, optional): market conditionId (0x…). Provide this OR wallet.
  - wallet (string, optional): 0x… address. Provide this OR market.
  - taker_only (boolean): only taker trades (default true); false adds maker fills for the full tape.
  - limit (number): max trades, 1-100 (default 20).
  - response_format ('markdown' | 'json'): default 'markdown'.

Returns: { market, user, count, trades:[{ wallet, name, side, outcome, price, size, usdcSize, timestamp, iso, conditionId, title, slug, transactionHash }] }.
Errors: "Provide either 'market' or 'wallet'." if neither is given.`,
      inputSchema: tradesInput,
      outputSchema: tradesOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        if (!args.market && !args.wallet) {
          throw new PolymarketApiError(400, "/trades", "Provide either 'market' (conditionId) or 'wallet'.");
        }
        const params: Record<string, string | number | boolean> = { limit: args.limit, takerOnly: args.taker_only };
        if (args.market) params.market = args.market;
        if (args.wallet) params.user = args.wallet;

        const trades = (await client.getTrades(params)).map(toTradeOutput);
        const structured = { market: args.market ?? null, user: args.wallet ?? null, count: trades.length, trades };

        if (trades.length === 0) {
          return renderResult(args.response_format as ResponseFormat, "No trades found.", structured);
        }

        const lines = trades.map((t) => {
          const when = t.iso ? t.iso.slice(0, 16).replace("T", " ") : "n/a";
          return `- ${when}  ${t.side} ${num(t.size)} @ ${t.price === null ? "n/a" : t.price.toFixed(3)} (${compactUsd(t.usdcSize)}) · ${t.outcome} — ${t.title}`;
        });
        const who = args.market
          ? `market ${args.market.slice(0, 10)}…`
          : `wallet ${args.wallet!.slice(0, 6)}…${args.wallet!.slice(-4)}`;
        const markdown = [`# Trades — ${who} (${trades.length})`, "", ...lines].join("\n");
        return renderResult(args.response_format as ResponseFormat, markdown, structured);
      } catch (error) {
        return renderError(error);
      }
    },
  );
}
