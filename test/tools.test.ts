/**
 * Unit tests for the new tools' pure output mappers (no network).
 * They translate Raw* API elements into the tool output shape; importing the
 * tool modules loads the SDK but never opens a client, so these stay offline.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { toClosedPositionOutput } from "../src/tools/getClosedPositions.js";
import { toEventOutput } from "../src/tools/getEvents.js";
import { toLeaderboardOutput } from "../src/tools/getLeaderboard.js";
import { toTradeOutput } from "../src/tools/getTrades.js";
import { toActivityOutput } from "../src/tools/getUserActivity.js";

describe("toTradeOutput", () => {
  it("computes usdcSize, iso, and a name fallback", () => {
    const t = toTradeOutput({
      proxyWallet: "0xabc",
      side: "BUY",
      price: 0.5,
      size: 100,
      timestamp: 1_700_000_000,
      outcome: "Yes",
      title: "T",
      slug: "s",
      conditionId: "0xc",
      name: "",
      pseudonym: "Ghost",
      transactionHash: "0xtx",
    });
    assert.equal(t.wallet, "0xabc");
    assert.equal(t.name, "Ghost"); // empty name -> pseudonym
    assert.equal(t.usdcSize, 50); // 0.5 * 100
    assert.equal(t.iso, "2023-11-14T22:13:20.000Z");
    assert.equal(t.side, "BUY");
  });
  it("nulls usdcSize when price or size is missing", () => {
    const t = toTradeOutput({ proxyWallet: "0x", size: 100 });
    assert.equal(t.price, null);
    assert.equal(t.usdcSize, null);
    assert.equal(t.iso, null);
    assert.equal(t.name, null);
  });
});

describe("toActivityOutput", () => {
  it("passes the type through and derives iso", () => {
    const a = toActivityOutput({ type: "REDEEM", timestamp: 1_700_000_000, usdcSize: 10, side: "SELL" });
    assert.equal(a.type, "REDEEM");
    assert.equal(a.usdcSize, 10);
    assert.equal(a.iso, "2023-11-14T22:13:20.000Z");
    assert.equal(a.side, "SELL");
  });
  it("returns safe defaults for an empty element", () => {
    const a = toActivityOutput({});
    assert.equal(a.type, "");
    assert.equal(a.timestamp, null);
    assert.equal(a.iso, null);
  });
});

describe("toClosedPositionOutput", () => {
  it("maps realized PnL fields, null-tolerant", () => {
    assert.deepEqual(toClosedPositionOutput({ title: "T", outcome: "Yes", realizedPnl: 8.3, avgPrice: 0.84 }), {
      title: "T",
      slug: "",
      outcome: "Yes",
      conditionId: "",
      avgPrice: 0.84,
      totalBought: null,
      realizedPnl: 8.3,
      curPrice: null,
    });
  });
});

describe("toLeaderboardOutput", () => {
  it("parses a string rank to a number and reads userName", () => {
    const e = toLeaderboardOutput({ rank: "1", proxyWallet: "0x", userName: "Bob", pnl: 100, vol: 200 }, 0);
    assert.equal(e.rank, 1);
    assert.equal(e.name, "Bob");
    assert.equal(e.pnl, 100);
    assert.equal(e.volume, 200);
  });
  it("falls back to index+1 when rank is missing or non-numeric", () => {
    assert.equal(toLeaderboardOutput({}, 4).rank, 5);
    assert.equal(toLeaderboardOutput({ rank: "abc" }, 2).rank, 3);
    assert.equal(toLeaderboardOutput({ userName: "" }, 0).name, null);
  });
});

describe("toEventOutput", () => {
  it("normalizes nested markets and coerces string volume/liquidity", () => {
    const e = toEventOutput({
      slug: "e",
      title: "E",
      volume: "1000",
      liquidity: "500",
      volume24hr: 50,
      active: true,
      closed: false,
      markets: [
        {
          slug: "m",
          question: "Q?",
          conditionId: "0xc",
          outcomes: '["Yes","No"]',
          clobTokenIds: '["1","2"]',
          outcomePrices: '["0.6","0.4"]',
        },
      ],
    });
    assert.equal(e.volume, 1000);
    assert.equal(e.liquidity, 500);
    assert.equal(e.volume24hr, 50);
    assert.equal(e.marketCount, 1);
    assert.equal(e.markets[0]!.question, "Q?");
    assert.equal(e.markets[0]!.outcomes[0]!.outcome, "Yes");
    assert.equal(e.markets[0]!.outcomes[0]!.impliedProbabilityPct, 60);
    assert.equal(e.markets[0]!.outcomes[1]!.impliedProbabilityPct, 40);
  });
  it("handles an event with no markets", () => {
    const e = toEventOutput({ slug: "e", title: "E" });
    assert.equal(e.marketCount, 0);
    assert.deepEqual(e.markets, []);
    assert.equal(e.volume, null);
  });
});
