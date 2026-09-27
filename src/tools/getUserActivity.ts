import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { PolymarketClient } from "../client.js";
import { MAX_ACTIVITY_ROWS } from "../constants.js";
import { capRows, compactUsd, isoFromUnix, num, renderError, renderResult } from "../format.js";
import { activityInput, activityOutput, ResponseFormat } from "../schemas.js";
import type { RawActivity } from "../types.js";

export function toActivityOutput(a: RawActivity) {
  return {
    type: a.type ?? "",
    timestamp: a.timestamp ?? null,
    iso: a.timestamp ? isoFromUnix(a.timestamp) : null,
    side: a.side ?? null,
    outcome: a.outcome ?? null,
    size: a.size ?? null,
    usdcSize: a.usdcSize ?? null,
    price: a.price ?? null,
    conditionId: a.conditionId ?? null,
    title: a.title ?? null,
    slug: a.slug ?? null,
    transactionHash: a.transactionHash ?? null,
  };
}

export function registerGetUserActivity(server: McpServer, client: PolymarketClient): void {
  server.registerTool(
    "polymarket_get_user_activity",
    {
      title: "Get Polymarket wallet activity",
      description: `Get a wallet's full on-chain ACTIVITY feed — beyond open positions: trades plus splits, merges, redeems, rewards, deposits and withdrawals.

Complements polymarket_get_positions (current holdings) and polymarket_get_trades (just trades) with the complete history.

Args:
  - wallet (string): 0x… address (42 chars).
  - type (string[], optional): filter to types like TRADE, SPLIT, MERGE, REDEEM, REWARD, DEPOSIT, WITHDRAWAL (default: all).
  - limit (number): max entries to request, 1-500 (default 50). At most 200 are returned.
  - response_format ('markdown' | 'json'): default 'markdown'.

Returns: { wallet, count, truncated, activities:[{ type, timestamp, iso, side, outcome, size, usdcSize, price, conditionId, title, slug, transactionHash }] }.
The 'truncated' flag is true when more entries existed than were returned.
An unknown wallet returns 0 activities.`,
      inputSchema: activityInput,
      outputSchema: activityOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const params: Record<string, string | number | Array<string | number>> = {
          user: args.wallet,
          limit: args.limit,
        };
        if (args.type && args.type.length > 0) params.type = args.type;

        const all = (await client.getActivity(params)).map(toActivityOutput);
        // Widest response this server emits (up to 500 rows) — bound the structured payload too,
        // not just the markdown, so a big wallet can't blow up the caller.
        const { rows: activities, truncated } = capRows(all, MAX_ACTIVITY_ROWS);
        const structured = { wallet: args.wallet, count: activities.length, activities, truncated };

        if (activities.length === 0) {
          return renderResult(
            args.response_format as ResponseFormat,
            `No activity for ${args.wallet}.`,
            structured,
          );
        }

        const lines = activities.map((a) => {
          const when = a.iso ? a.iso.slice(0, 16).replace("T", " ") : "n/a";
          const what = a.title ? ` · ${a.outcome ?? ""} — ${a.title}` : "";
          const val = a.usdcSize === null ? "" : ` (${compactUsd(a.usdcSize)})`;
          return `- ${when}  **${a.type}**${a.side ? ` ${a.side}` : ""}${a.size === null ? "" : ` ${num(a.size)}`}${val}${what}`;
        });
        const markdown = [
          `# Activity — ${args.wallet.slice(0, 6)}…${args.wallet.slice(-4)} (${activities.length})`,
          "",
          ...lines,
          ...(truncated ? ["", `_(showing the first ${MAX_ACTIVITY_ROWS} of ${all.length} entries — narrow with \`type\` or a smaller \`limit\`)_`] : []),
        ].join("\n");
        return renderResult(args.response_format as ResponseFormat, markdown, structured);
      } catch (error) {
        return renderError(error);
      }
    },
  );
}
