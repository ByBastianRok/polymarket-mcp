import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { PolymarketClient } from "../client.js";
import { compactUsd, isoFromUnix, num, renderError, renderResult, round } from "../format.js";
import { ResponseFormat, xrayInput, xrayOutput } from "../schemas.js";
import { toTradeOutput } from "./getTrades.js";
import { toMarketOutput } from "../format.js";

export function registerXray(server: McpServer, client: PolymarketClient): void {
  server.registerTool(
    "polymarket_xray",
    {
      title: "X-ray a Polymarket market",
      description: `The one-shot deep look at a market: detail + executable quote + whales + recent price history + recent trade tape, all in one call (several API calls bundled). Identify by token_id OR slug + outcome.

Args:
  - token_id (string, optional) OR slug (string) + outcome (string).
  - history_interval ('1h'|'6h'|'1d'|'1w'|'1m'|'max'): default '1d'.
  - trade_limit (1-50, default 10), holder_limit (1-20, default 5).

Returns: { tokenId, outcome, slug, question, detail, quote, whales, history, tape } (sections null-tolerant).`,
      inputSchema: xrayInput,
      outputSchema: xrayOutput,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        const resolved = await client.resolveToken({ tokenId: args.token_id, slug: args.slug, outcome: args.outcome });
        const tokenId = resolved.tokenId;
        const conditionId = resolved.market?.conditionId ?? null;

        const [midpoint, ask, bid, spread, last, holders, history, trades] = await Promise.all([
          client.getMidpoint(tokenId).catch(() => null),
          client.getPrice(tokenId, "SELL").catch(() => null), // ask = pay-to-buy
          client.getPrice(tokenId, "BUY").catch(() => null), // bid = receive-to-sell
          client.getSpread(tokenId).catch(() => null),
          client.getLastTradePrice(tokenId).catch(() => null),
          conditionId ? client.getHolders(conditionId, args.holder_limit).catch(() => null) : Promise.resolve(null),
          client.getPricesHistory({ market: tokenId, interval: args.history_interval }).catch(() => null),
          conditionId ? client.getTrades({ market: conditionId, limit: args.trade_limit, takerOnly: false }).catch(() => null) : Promise.resolve(null),
        ]);

        const detail = resolved.market ? toMarketOutput(resolved.market) : null;
        const quote = {
          midpoint,
          buyPrice: ask,
          sellPrice: bid,
          spread,
          impliedProbabilityPct: midpoint === null ? null : round(midpoint * 100, 2),
          lastTradePrice: last?.price ?? null,
          lastTradeSide: last?.side ?? null,
        };

        const whales = holders
          ? {
              outcomes: holders.map((g) => ({
                token: g.token ?? "",
                holders: (g.holders ?? []).slice(0, args.holder_limit).map((h) => ({
                  name: h.name || h.pseudonym || (h.proxyWallet ? `${h.proxyWallet.slice(0, 6)}…` : "anon"),
                  shares: round(h.amount ?? 0, 2),
                })),
              })),
            }
          : null;

        const pts = (history?.history ?? []).filter((h) => Number.isFinite(h.t) && Number.isFinite(h.p));
        const historyOut =
          pts.length === 0
            ? null
            : {
                interval: args.history_interval,
                count: pts.length,
                first: round(pts[0]!.p, 4),
                last: round(pts[pts.length - 1]!.p, 4),
                min: round(Math.min(...pts.map((h) => h.p)), 4),
                max: round(Math.max(...pts.map((h) => h.p)), 4),
                recentPoints: pts.slice(-6).map((h) => ({ iso: isoFromUnix(h.t), p: round(h.p, 4) })),
              };

        const tape = trades ? trades.map(toTradeOutput) : null;

        const structured = {
          tokenId,
          outcome: resolved.outcome ?? null,
          slug: resolved.market?.slug ?? args.slug ?? null,
          question: resolved.market?.question ?? null,
          detail,
          quote,
          whales,
          history: historyOut,
          tape,
        };

        const title = resolved.market?.question ?? `token ${tokenId.slice(0, 10)}…`;
        const md: string[] = [`# 🩺 X-ray — ${title}${resolved.outcome ? ` (${resolved.outcome})` : ""}`, ""];
        md.push(
          "## Quote",
          `- Mid ${midpoint === null ? "n/a" : `${(midpoint * 100).toFixed(1)}%`} · Buy ${ask === null ? "n/a" : ask.toFixed(3)} · Sell ${bid === null ? "n/a" : bid.toFixed(3)} · Spread ${spread === null ? "n/a" : spread.toFixed(3)} · Last ${last?.price == null ? "n/a" : last.price.toFixed(3)}`,
        );
        if (detail) {
          md.push("", "## Detail", `- Volume ${compactUsd(detail.volume)} · Liquidity ${compactUsd(detail.liquidity)} · Closes ${detail.endDate?.slice(0, 10) ?? "n/a"} · ${detail.closed ? "CLOSED" : detail.acceptingOrders ? "open" : "not accepting"}`);
        }
        if (historyOut) {
          md.push("", `## History (${historyOut.interval})`, `- Now ${(historyOut.last * 100).toFixed(1)}% · Start ${(historyOut.first * 100).toFixed(1)}% · Range ${(historyOut.min * 100).toFixed(1)}–${(historyOut.max * 100).toFixed(1)}%`);
        }
        if (whales && whales.outcomes.length) {
          md.push("", "## Whales");
          for (const o of whales.outcomes) {
            md.push(`- ${o.holders.map((h) => `${h.name} (${num(h.shares)})`).join(", ") || "(none)"}`);
          }
        }
        if (tape && tape.length) {
          md.push("", "## Recent trades");
          for (const t of tape.slice(0, args.trade_limit)) {
            md.push(`- ${t.iso?.slice(0, 16).replace("T", " ") ?? "n/a"} ${t.side} ${num(t.size)} @ ${t.price === null ? "n/a" : t.price.toFixed(3)} · ${t.outcome}`);
          }
        }
        return renderResult(args.response_format as ResponseFormat, md.join("\n"), structured);
      } catch (error) {
        return renderError(error);
      }
    },
  );
}
