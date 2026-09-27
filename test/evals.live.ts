/**
 * Live evals (require network + a built dist/).
 *
 * These drive the REAL server over stdio via the MCP client SDK and assert on
 * INVARIANTS that hold regardless of which markets exist or what today's prices
 * are — the SPEC's "respuesta verificable y estable", not "el precio del momento".
 *
 * Run with:  npm run eval     (builds first, then runs this file)
 * They are intentionally NOT part of `npm test` (which stays offline & instant).
 */

import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// Point the server's local stores at a throwaway dir so evals never touch the real ledger/calibration.
const EVAL_DATA_DIR = join(tmpdir(), `polymarket-eval-${process.pid}`);

const TIMEOUT = 45_000;

const client = new Client({ name: "polymarket-eval", version: "1.0.0" });
let transport: StdioClientTransport;

/** A live market we discover once and reuse across evals (so we hardcode nothing). */
let sample: { slug: string; outcome: string; conditionId: string } | null = null;

async function call(name: string, args: Record<string, unknown>): Promise<any> {
  return client.callTool({ name, arguments: args });
}

before(async () => {
  transport = new StdioClientTransport({
    command: "node",
    args: ["dist/index.js"],
    env: { ...process.env, POLYMARKET_DATA_DIR: EVAL_DATA_DIR },
  });
  await client.connect(transport);

  // Discover a usable market: prefer a "bitcoin" hit, fall back to top markets.
  // "Usable" = has a named outcome with a CLOB token id (so book/history work).
  for (const args of [{ query: "bitcoin", limit: 15 }, { limit: 15 }]) {
    const r = await call("polymarket_search_markets", args);
    const markets: any[] = r.structuredContent?.markets ?? [];
    const m = markets.find((mk) => mk.outcomes?.some((o: any) => o.tokenId));
    if (m) {
      const o = m.outcomes.find((x: any) => x.tokenId);
      sample = { slug: m.slug, outcome: o.outcome, conditionId: m.conditionId };
      break;
    }
  }
});

after(async () => {
  await client.close();
});

describe("live evals — invariants against the real Polymarket API", () => {
  it("E1: exposes exactly the 23 tools (13 read-only + 5 paper + 5 analytics)", { timeout: TIMEOUT }, async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    assert.deepEqual(names, [
      "polymarket_calibration_report",
      "polymarket_calibration_snapshot",
      "polymarket_daily_digest",
      "polymarket_find_arbitrage",
      "polymarket_get_closed_positions",
      "polymarket_get_events",
      "polymarket_get_leaderboard",
      "polymarket_get_market",
      "polymarket_get_market_holders",
      "polymarket_get_open_interest",
      "polymarket_get_orderbook",
      "polymarket_get_positions",
      "polymarket_get_price_history",
      "polymarket_get_quote",
      "polymarket_get_trades",
      "polymarket_get_user_activity",
      "polymarket_paper_close",
      "polymarket_paper_delete",
      "polymarket_paper_open",
      "polymarket_paper_reset",
      "polymarket_paper_status",
      "polymarket_search_markets",
      "polymarket_xray",
    ]);
  });

  it("E2: search returns well-formed markets with slug + question", { timeout: TIMEOUT }, async () => {
    const r = await call("polymarket_search_markets", { query: "bitcoin", limit: 5 });
    assert.equal(r.isError ?? false, false);
    const sc = r.structuredContent;
    assert.ok(sc.count >= 1, "expected at least one bitcoin market");
    for (const m of sc.markets) {
      assert.ok(typeof m.slug === "string" && m.slug.length > 0);
      assert.ok(typeof m.question === "string" && m.question.length > 0);
    }
  });

  it("E3: every outcome's implied probability is within [0,1]", { timeout: TIMEOUT }, async () => {
    const r = await call("polymarket_search_markets", { limit: 20 });
    for (const m of r.structuredContent.markets) {
      for (const o of m.outcomes) {
        if (o.price !== null) {
          assert.ok(o.price >= 0 && o.price <= 1, `price out of range: ${o.price} (${m.slug})`);
        }
      }
    }
  });

  it("E4: top markets come back sorted by volume (first >= last)", { timeout: TIMEOUT }, async () => {
    const r = await call("polymarket_search_markets", { limit: 10 });
    const vols: number[] = r.structuredContent.markets
      .map((m: any) => m.volume)
      .filter((v: unknown): v is number => typeof v === "number");
    if (vols.length >= 2) {
      assert.ok(vols[0]! >= vols[vols.length - 1]!, "top markets not ordered by volume");
    }
  });

  it("E5: get_market echoes the slug and exposes 0x conditionId + token ids", { timeout: TIMEOUT }, async () => {
    assert.ok(sample, "no usable sample market discovered");
    const r = await call("polymarket_get_market", { slug: sample!.slug });
    assert.equal(r.isError ?? false, false);
    const m = r.structuredContent.market;
    assert.equal(m.slug, sample!.slug);
    assert.ok(/^0x[0-9a-fA-F]+$/.test(m.conditionId), `conditionId not 0x…: ${m.conditionId}`);
    assert.ok(m.outcomes.length >= 2);
    assert.ok(m.outcomes.some((o: any) => typeof o.tokenId === "string" && o.tokenId.length > 20));
  });

  it("E6: order book has bestBid <= bestAsk and a non-negative spread", { timeout: TIMEOUT }, async () => {
    assert.ok(sample, "no usable sample market discovered");
    const r = await call("polymarket_get_orderbook", { slug: sample!.slug, outcome: sample!.outcome });
    assert.equal(r.isError ?? false, false);
    const b = r.structuredContent;
    assert.ok(typeof b.tokenId === "string" && b.tokenId.length > 0);
    if (b.bestBid !== null && b.bestAsk !== null) {
      assert.ok(b.bestBid <= b.bestAsk, `crossed book: bid ${b.bestBid} > ask ${b.bestAsk}`);
      assert.ok(b.spread >= 0, `negative spread: ${b.spread}`);
    }
    if (b.impliedProbabilityPct !== null) {
      assert.ok(b.impliedProbabilityPct >= 0 && b.impliedProbabilityPct <= 100);
    }
  });

  it("E7: price history points are probabilities in [0,1], time non-decreasing", { timeout: TIMEOUT }, async () => {
    assert.ok(sample, "no usable sample market discovered");
    const r = await call("polymarket_get_price_history", {
      slug: sample!.slug,
      outcome: sample!.outcome,
      interval: "1w",
    });
    assert.equal(r.isError ?? false, false);
    const pts = r.structuredContent.points;
    let prevT = -Infinity;
    for (const p of pts) {
      assert.ok(p.p >= 0 && p.p <= 1, `price out of range: ${p.p}`);
      assert.ok(p.t >= prevT, "timestamps not non-decreasing");
      prevT = p.t;
    }
  });

  it("E8: positions for the zero address is a clean empty result, not an error", { timeout: TIMEOUT }, async () => {
    const r = await call("polymarket_get_positions", {
      wallet: "0x0000000000000000000000000000000000000000",
    });
    assert.equal(r.isError ?? false, false);
    assert.ok(typeof r.structuredContent.openPositions === "number");
    assert.ok(r.structuredContent.openPositions >= 0);
  });

  it("E9: holders returns a well-formed outcomes array", { timeout: TIMEOUT }, async () => {
    assert.ok(sample, "no usable sample market discovered");
    const r = await call("polymarket_get_market_holders", { slug: sample!.slug });
    assert.equal(r.isError ?? false, false);
    assert.ok(Array.isArray(r.structuredContent.outcomes));
  });

  it("E10: a nonsense query returns 0 markets gracefully (no crash)", { timeout: TIMEOUT }, async () => {
    const r = await call("polymarket_search_markets", { query: "zzq-not-a-real-market-xyz-000" });
    assert.equal(r.isError ?? false, false);
    assert.equal(r.structuredContent.count, 0);
  });

  it("E11: an unknown slug yields an actionable error, not a silent success", { timeout: TIMEOUT }, async () => {
    const r = await call("polymarket_get_market", { slug: "definitely-not-a-real-slug-000000" });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /No market found/i);
  });

  it("E14: quote — midpoint in [0,1], buy >= sell, spread >= 0", { timeout: TIMEOUT }, async () => {
    assert.ok(sample, "no usable sample market discovered");
    const r = await call("polymarket_get_quote", { slug: sample!.slug, outcome: sample!.outcome });
    assert.equal(r.isError ?? false, false);
    const q = r.structuredContent;
    assert.ok(typeof q.tokenId === "string" && q.tokenId.length > 0);
    if (q.midpoint !== null) assert.ok(q.midpoint >= 0 && q.midpoint <= 1, `midpoint out of range: ${q.midpoint}`);
    if (q.buyPrice !== null && q.sellPrice !== null) {
      assert.ok(q.buyPrice >= q.sellPrice, `buy < sell: ${q.buyPrice} < ${q.sellPrice}`);
    }
    if (q.spread !== null) assert.ok(q.spread >= 0, `negative spread: ${q.spread}`);
  });

  it("E12: events group markets; nested implied probabilities in [0,100]", { timeout: TIMEOUT }, async () => {
    const r = await call("polymarket_get_events", { limit: 5 });
    assert.equal(r.isError ?? false, false);
    const sc = r.structuredContent;
    assert.ok(sc.count >= 1, "expected at least one event");
    for (const e of sc.events) {
      assert.ok(typeof e.slug === "string" && e.slug.length > 0);
      assert.ok(Array.isArray(e.markets));
      assert.equal(e.marketCount, e.markets.length);
      for (const m of e.markets) {
        for (const o of m.outcomes) {
          if (o.impliedProbabilityPct !== null) {
            assert.ok(
              o.impliedProbabilityPct >= 0 && o.impliedProbabilityPct <= 100,
              `prob out of range: ${o.impliedProbabilityPct}`,
            );
          }
        }
      }
    }
  });

  it("E13: market trades have a valid side, price in [0,1], size >= 0", { timeout: TIMEOUT }, async () => {
    assert.ok(sample, "no usable sample market discovered");
    const r = await call("polymarket_get_trades", { market: sample!.conditionId, taker_only: false, limit: 10 });
    assert.equal(r.isError ?? false, false);
    for (const t of r.structuredContent.trades) {
      assert.ok(["BUY", "SELL"].includes(t.side), `unexpected side: ${t.side}`);
      if (t.price !== null) assert.ok(t.price >= 0 && t.price <= 1, `price out of range: ${t.price}`);
      if (t.size !== null) assert.ok(t.size >= 0, `negative size: ${t.size}`);
    }
  });

  it("E15: leaderboard by PnL is ranked high-to-low with 0x wallets", { timeout: TIMEOUT }, async () => {
    const r = await call("polymarket_get_leaderboard", { order_by: "PNL", time_period: "MONTH", limit: 5 });
    assert.equal(r.isError ?? false, false);
    const entries = r.structuredContent.entries;
    assert.ok(entries.length >= 1, "expected at least one leaderboard entry");
    for (const e of entries) assert.ok(/^0x[0-9a-fA-F]+$/.test(e.wallet), `wallet not 0x…: ${e.wallet}`);
    const pnls = entries.map((e: any) => e.pnl).filter((v: unknown): v is number => typeof v === "number");
    if (pnls.length >= 2) assert.ok(pnls[0]! >= pnls[pnls.length - 1]!, "not ranked by PnL desc");
  });

  it("E16: activity for the zero address is a clean empty result", { timeout: TIMEOUT }, async () => {
    const r = await call("polymarket_get_user_activity", { wallet: "0x0000000000000000000000000000000000000000" });
    assert.equal(r.isError ?? false, false);
    assert.ok(Array.isArray(r.structuredContent.activities));
    assert.ok(r.structuredContent.count >= 0);
  });

  it("E17: open interest values are non-negative numbers", { timeout: TIMEOUT }, async () => {
    assert.ok(sample, "no usable sample market discovered");
    const r = await call("polymarket_get_open_interest", { condition_ids: [sample!.conditionId] });
    assert.equal(r.isError ?? false, false);
    for (const o of r.structuredContent.openInterest) {
      if (o.value !== null) assert.ok(o.value >= 0, `negative OI: ${o.value}`);
    }
  });

  it("E18: closed positions for the zero address is a clean empty result", { timeout: TIMEOUT }, async () => {
    const r = await call("polymarket_get_closed_positions", { wallet: "0x0000000000000000000000000000000000000000" });
    assert.equal(r.isError ?? false, false);
    assert.ok(Array.isArray(r.structuredContent.positions));
    assert.equal(typeof r.structuredContent.totalRealizedPnl, "number");
  });

  it("E19: find_arbitrage runs; any flagged arb is internally consistent", { timeout: TIMEOUT }, async () => {
    const r = await call("polymarket_find_arbitrage", { scan_top: 5 });
    assert.equal(r.isError ?? false, false);
    assert.ok(Array.isArray(r.structuredContent.arbs));
    for (const a of r.structuredContent.arbs) {
      assert.ok(a.legs.length >= 2, "an arb needs ≥2 legs");
      assert.ok(a.netEdge <= a.grossEdge + 1e-9, "net edge can't exceed gross");
      assert.ok(a.netEdgePct >= 0.5, "flagged arbs must clear min_edge_pct");
    }
  });

  it("E20: xray returns a composed view with a valid quote", { timeout: TIMEOUT }, async () => {
    assert.ok(sample, "no usable sample market discovered");
    const r = await call("polymarket_xray", { slug: sample!.slug, outcome: sample!.outcome });
    assert.equal(r.isError ?? false, false);
    assert.ok(typeof r.structuredContent.tokenId === "string" && r.structuredContent.tokenId.length > 0);
    const mid = r.structuredContent.quote?.midpoint;
    if (mid !== null && mid !== undefined) assert.ok(mid >= 0 && mid <= 1, `midpoint out of range: ${mid}`);
  });

  it("E21: calibration_snapshot records into buckets 0-9", { timeout: TIMEOUT }, async () => {
    const r = await call("polymarket_calibration_snapshot", { limit: 5 });
    assert.equal(r.isError ?? false, false);
    assert.ok(r.structuredContent.recorded >= 0);
    for (const b of r.structuredContent.byBucket) assert.ok(b.bucket >= 0 && b.bucket <= 9, `bad bucket ${b.bucket}`);
  });

  it("E22: calibration_report runs (curve array; brier null or in [0,2])", { timeout: TIMEOUT }, async () => {
    const r = await call("polymarket_calibration_report", {});
    assert.equal(r.isError ?? false, false);
    assert.ok(Array.isArray(r.structuredContent.curve));
    const brier = r.structuredContent.brier;
    if (brier !== null) assert.ok(brier >= 0 && brier <= 2, `brier out of range: ${brier}`);
  });

  it("E23: daily_digest returns all four sections", { timeout: TIMEOUT }, async () => {
    const r = await call("polymarket_daily_digest", { arb_scan_top: 2, movers_limit: 3 });
    assert.equal(r.isError ?? false, false);
    const sc = r.structuredContent;
    assert.ok(sc.paper && sc.arbs && Array.isArray(sc.movers) && sc.calibration);
  });
});
