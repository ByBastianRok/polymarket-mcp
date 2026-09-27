import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { normalizeMarket, PolymarketApiError, type PolymarketClient } from "../client.js";
import { compactUsd, dateOnly, renderError, renderResult, toMarketOutput } from "../format.js";
import { eventsInput, eventsOutput, ResponseFormat } from "../schemas.js";
import type { RawEvent } from "../types.js";

function toNum(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Raw Gamma event -> the clean event output (nested markets normalized like a market). */
export function toEventOutput(e: RawEvent) {
  const markets = (e.markets ?? []).map((rm) => {
    const o = toMarketOutput(normalizeMarket(rm));
    return {
      question: o.question,
      slug: o.slug,
      conditionId: o.conditionId,
      outcomes: o.outcomes,
      volume: o.volume,
      closed: o.closed,
    };
  });
  return {
    slug: e.slug ?? "",
    title: e.title ?? "",
    startDate: e.startDate ?? null,
    endDate: e.endDate ?? null,
    active: e.active ?? false,
    closed: e.closed ?? false,
    volume: toNum(e.volume),
    liquidity: toNum(e.liquidity),
    volume24hr: e.volume24hr ?? null,
    negRisk: e.negRisk ?? false,
    marketCount: markets.length,
    markets,
  };
}

export function registerGetEvents(server: McpServer, client: PolymarketClient): void {
  server.registerTool(
    "polymarket_get_events",
    {
      title: "Get Polymarket events",
      description: `Get Polymarket EVENTS, which group related markets under one question (e.g. a tournament or election, with a market per team/candidate).

Use this when a question spans many outcomes: one event carries all its markets. Pass a slug for one event, or omit it for the top events by 24h volume.

Args:
  - slug (string, optional): event slug for one event with all its markets. If omitted, returns top events.
  - limit (number): max events when listing, 1-20 (default 5).
  - active_only (boolean): only open/unresolved events (default true).
  - response_format ('markdown' | 'json'): default 'markdown'.

Returns: { count, events:[{ slug, title, startDate, endDate, active, closed, volume, liquidity, volume24hr, negRisk, marketCount, markets:[{ question, slug, conditionId, outcomes, volume, closed }] }] }.
Errors: "No event found for slug '…'" if the slug is wrong.`,
      inputSchema: eventsInput,
      outputSchema: eventsOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        let events: RawEvent[];
        if (args.slug) {
          const ev = await client.getEventBySlug(args.slug);
          if (!ev || !ev.slug) {
            throw new PolymarketApiError(
              404,
              "/events",
              `No event found for slug '${args.slug}'. Verify it (it's the event page slug, not a market slug).`,
            );
          }
          events = [ev];
        } else {
          events = await client.listEvents({
            limit: args.limit,
            order: "volume24hr",
            ascending: false,
            ...(args.active_only ? { active: true, closed: false } : {}),
          });
        }

        const out = events.slice(0, args.limit).map(toEventOutput);
        const structured = { count: out.length, events: out };

        if (out.length === 0) {
          return renderResult(args.response_format as ResponseFormat, "No events found.", structured);
        }

        const blocks = out.map((e) => {
          const status = e.closed ? "CLOSED" : e.active ? "open" : "inactive";
          const lines = [
            `### ${e.title || e.slug}`,
            `- Slug: \`${e.slug}\``,
            `- Window: ${dateOnly(e.startDate)} → ${dateOnly(e.endDate)} · ${status}`,
            `- Volume: ${compactUsd(e.volume)} · Liquidity: ${compactUsd(e.liquidity)} · 24h: ${compactUsd(e.volume24hr)} · ${e.marketCount} market(s)`,
          ];
          for (const m of e.markets.slice(0, 12)) {
            const implied = m.outcomes
              .map((o) => `${o.outcome} ${o.impliedProbabilityPct === null ? "n/a" : `${o.impliedProbabilityPct}%`}`)
              .join(" · ");
            lines.push(`   • ${m.question} — ${implied}`);
          }
          return lines.join("\n");
        });

        const header = args.slug ? `# Event — ${out[0]!.title}` : `# Top Polymarket events by 24h volume — ${out.length}`;
        const markdown = [header, "", ...blocks].join("\n\n");
        return renderResult(args.response_format as ResponseFormat, markdown, structured);
      } catch (error) {
        return renderError(error);
      }
    },
  );
}
