/**
 * Unit tests for the pure formatting helpers (no network).
 *
 * These lock in the human-facing formatting (USD, %, dates) so a future change
 * that accidentally alters how numbers render fails loudly instead of silently.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  compactUsd,
  dateOnly,
  isoFromUnix,
  marketMarkdownBlock,
  num,
  pct,
  round,
  signedUsd,
  toMarketOutput,
} from "../src/format.js";
import type { MarketSummary } from "../src/types.js";

/** Build a MarketSummary with sensible defaults; override only what a test cares about. */
function mkMarket(partial: Partial<MarketSummary> = {}): MarketSummary {
  return {
    slug: "test-market",
    question: "Will X happen?",
    conditionId: "0xcond",
    outcomes: [
      { outcome: "Yes", tokenId: "111", price: 0.6 },
      { outcome: "No", tokenId: "222", price: 0.4 },
    ],
    volume: 1_610_000,
    liquidity: 98_400,
    volume24hr: 124_100,
    endDate: "2026-08-01T00:00:00Z",
    startDate: "2026-07-01T00:00:00Z",
    active: true,
    closed: false,
    acceptingOrders: true,
    enableOrderBook: true,
    negRisk: false,
    eventSlug: "ev",
    description: "desc",
    ...partial,
  };
}

describe("round", () => {
  it("rounds to the given number of digits", () => {
    assert.equal(round(1.2345, 2), 1.23);
    assert.equal(round(1.2355, 2), 1.24);
    assert.equal(round(10, 0), 10);
    assert.equal(round(0.6 * 100, 1), 60);
  });
});

describe("compactUsd", () => {
  it("returns n/a for null/undefined/non-finite", () => {
    assert.equal(compactUsd(null), "n/a");
    assert.equal(compactUsd(undefined), "n/a");
    assert.equal(compactUsd(Infinity), "n/a");
    assert.equal(compactUsd(NaN), "n/a");
  });
  it("scales into k / M / B", () => {
    assert.equal(compactUsd(500), "$500.00");
    assert.equal(compactUsd(0), "$0.00");
    assert.equal(compactUsd(98_400), "$98.4k");
    assert.equal(compactUsd(1_610_000), "$1.61M");
    assert.equal(compactUsd(2_500_000_000), "$2.50B");
  });
});

describe("pct", () => {
  it("formats a 0..1 probability as a percentage", () => {
    assert.equal(pct(0.999), "99.9%");
    assert.equal(pct(0.1), "10.0%");
    assert.equal(pct(1), "100.0%");
    assert.equal(pct(null), "n/a");
  });
});

describe("num", () => {
  it("adds thousands separators and caps decimals", () => {
    assert.equal(num(1234.5), "1,234.5");
    assert.equal(num(1_000_000), "1,000,000");
    assert.equal(num(null), "n/a");
  });
});

describe("signedUsd", () => {
  it("prefixes a + for positive amounts", () => {
    assert.equal(signedUsd(1000), "+$1.0k");
    assert.equal(signedUsd(0), "$0.00");
    assert.equal(signedUsd(-1000), "$-1.0k");
    assert.equal(signedUsd(null), "n/a");
  });
});

describe("dateOnly", () => {
  it("keeps just the YYYY-MM-DD part", () => {
    assert.equal(dateOnly("2026-08-01T00:00:00Z"), "2026-08-01");
    assert.equal(dateOnly(null), "n/a");
    assert.equal(dateOnly(""), "n/a");
  });
});

describe("isoFromUnix", () => {
  it("converts unix seconds to an ISO string", () => {
    assert.equal(isoFromUnix(0), "1970-01-01T00:00:00.000Z");
    assert.equal(isoFromUnix(1_600_000_000), "2020-09-13T12:26:40.000Z");
  });
});

describe("toMarketOutput", () => {
  it("computes impliedProbabilityPct from price and passes null through", () => {
    const out = toMarketOutput(
      mkMarket({
        outcomes: [
          { outcome: "Yes", tokenId: "111", price: 0.6 },
          { outcome: "No", tokenId: "222", price: null },
        ],
      }),
    );
    assert.equal(out.outcomes[0]!.impliedProbabilityPct, 60);
    assert.equal(out.outcomes[1]!.impliedProbabilityPct, null);
    assert.equal(out.slug, "test-market");
    assert.equal(out.conditionId, "0xcond");
  });
});

describe("marketMarkdownBlock", () => {
  it("includes the slug and an 'open' status for a live market", () => {
    const md = marketMarkdownBlock(mkMarket());
    assert.ok(md.includes("- Slug: `test-market`"));
    assert.ok(md.includes("· open"));
    assert.ok(md.includes("Yes 60.0%"));
  });
  it("marks a resolved market as CLOSED", () => {
    const md = marketMarkdownBlock(mkMarket({ closed: true, acceptingOrders: false }));
    assert.ok(md.includes("CLOSED"));
  });
});
