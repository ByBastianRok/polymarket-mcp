/**
 * Unit tests for the client's pure logic (no network):
 *  - normalizeMarket: the core "gotcha" — Gamma returns `outcomes`,
 *    `outcomePrices` and `clobTokenIds` as JSON-ENCODED STRINGS that must be
 *    parsed and zipped index-by-index. If this breaks, every tool lies.
 *  - resolveToken: the no-network branches (explicit token_id passthrough, and
 *    the "provide either token_id or slug" guard).
 *  - PolymarketApiError: carries the HTTP status for actionable messages.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizeMarket, PolymarketApiError, PolymarketClient } from "../src/client.js";
import type { RawMarket } from "../src/types.js";

describe("normalizeMarket", () => {
  it("parses JSON-string fields and zips outcome/token/price by index", () => {
    const raw: RawMarket = {
      slug: "will-x-happen",
      question: "Will X happen?",
      conditionId: "0xcond",
      outcomes: '["Yes","No"]',
      clobTokenIds: '["111","222"]',
      outcomePrices: '["0.6","0.4"]',
      volumeNum: 1000,
      liquidityNum: 500,
      volume24hr: 50,
      endDate: "2026-08-01T00:00:00Z",
      active: true,
      closed: false,
      acceptingOrders: true,
      enableOrderBook: true,
      negRisk: false,
      events: [{ slug: "ev" }],
    };
    const m = normalizeMarket(raw);
    assert.deepEqual(m.outcomes, [
      { outcome: "Yes", tokenId: "111", price: 0.6 },
      { outcome: "No", tokenId: "222", price: 0.4 },
    ]);
    assert.equal(m.slug, "will-x-happen");
    assert.equal(m.conditionId, "0xcond");
    assert.equal(m.volume, 1000);
    assert.equal(m.liquidity, 500);
    assert.equal(m.eventSlug, "ev");
  });

  it("also accepts real arrays (not only JSON strings)", () => {
    const m = normalizeMarket({
      slug: "s",
      outcomes: ["Yes", "No"],
      clobTokenIds: ["111", "222"],
      outcomePrices: ["0.7", "0.3"],
    });
    assert.equal(m.outcomes[0]!.outcome, "Yes");
    assert.equal(m.outcomes[0]!.tokenId, "111");
    assert.equal(m.outcomes[0]!.price, 0.7);
  });

  it("pairs a missing token id / price as null instead of shifting", () => {
    const m = normalizeMarket({
      slug: "s",
      outcomes: '["Yes","No","Maybe"]',
      clobTokenIds: '["111"]',
      outcomePrices: '["0.5"]',
    });
    assert.equal(m.outcomes.length, 3);
    assert.equal(m.outcomes[0]!.tokenId, "111");
    assert.equal(m.outcomes[0]!.price, 0.5);
    assert.equal(m.outcomes[1]!.tokenId, null);
    assert.equal(m.outcomes[1]!.price, null);
    assert.equal(m.outcomes[2]!.tokenId, null);
  });

  it("falls back to string volume/liquidity when *Num fields are absent", () => {
    const m = normalizeMarket({ slug: "s", volume: "123.4", liquidity: "" });
    assert.equal(m.volume, 123.4);
    assert.equal(m.liquidity, null);
  });

  it("prefers the numeric *Num fields over the string ones", () => {
    const m = normalizeMarket({ slug: "s", volume: "1", volumeNum: 999 });
    assert.equal(m.volume, 999);
  });

  it("returns safe defaults for an essentially empty market", () => {
    const m = normalizeMarket({});
    assert.equal(m.slug, "");
    assert.equal(m.question, "");
    assert.deepEqual(m.outcomes, []);
    assert.equal(m.volume, null);
    assert.equal(m.closed, false);
    assert.equal(m.active, false);
    assert.equal(m.eventSlug, null);
  });
});

describe("PolymarketClient.resolveToken", () => {
  it("passes an explicit token_id straight through (no network)", async () => {
    const client = new PolymarketClient();
    const resolved = await client.resolveToken({ tokenId: "0x777" });
    assert.deepEqual(resolved, { tokenId: "0x777" });
  });

  it("rejects with a 400 when neither token_id nor slug is given", async () => {
    const client = new PolymarketClient();
    await assert.rejects(
      () => client.resolveToken({}),
      (err: unknown) => err instanceof PolymarketApiError && err.status === 400,
    );
  });
});

describe("PolymarketApiError", () => {
  it("carries the HTTP status and endpoint", () => {
    const err = new PolymarketApiError(404, "/markets", "not found");
    assert.ok(err instanceof Error);
    assert.equal(err.status, 404);
    assert.equal(err.endpoint, "/markets");
    assert.equal(err.name, "PolymarketApiError");
    assert.equal(err.message, "not found");
  });
});
