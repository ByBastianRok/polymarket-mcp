/**
 * Unit tests for the pure SDK mappers (no network).
 *
 * These lock in the translation from the official SDK's shapes to the internal
 * `RawBook`/`RawPricesHistory` shapes the tools consume — the seam that lets the
 * order-book / price-history tools stay unchanged while the transport moved to
 * `@polymarket/client`. Importing this module loads the SDK but never opens a
 * client (mappers are pure), so it stays offline.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  mapDecimal,
  SDK_INTERVALS,
  sdkOrderBookToRawBook,
  sdkPriceHistoryToRaw,
} from "../src/clobSdk.js";

describe("mapDecimal", () => {
  it("parses SDK decimal strings to numbers", () => {
    assert.equal(mapDecimal("0.53"), 0.53);
    assert.equal(mapDecimal("0"), 0);
    assert.equal(mapDecimal(0.42), 0.42);
  });
  it("returns null for empty / nullish / non-finite", () => {
    assert.equal(mapDecimal(""), null);
    assert.equal(mapDecimal(null), null);
    assert.equal(mapDecimal(undefined), null);
    assert.equal(mapDecimal("nope"), null);
    assert.equal(mapDecimal(Infinity), null);
  });
});

describe("sdkOrderBookToRawBook", () => {
  it("passes through string price/size and maps the header fields", () => {
    const raw = sdkOrderBookToRawBook(
      {
        assetId: "111",
        conditionId: "0xcond",
        timestamp: 1_700_000_000_000,
        hash: "0xhash",
        bids: [{ price: "0.44", size: "100" }],
        asks: [{ price: "0.45", size: "200" }],
      },
      "111",
    );
    assert.deepEqual(raw.bids, [{ price: "0.44", size: "100" }]);
    assert.deepEqual(raw.asks, [{ price: "0.45", size: "200" }]);
    assert.equal(raw.market, "0xcond");
    assert.equal(raw.asset_id, "111");
    assert.equal(raw.timestamp, "1700000000000"); // epoch ms stringified
    assert.equal(raw.hash, "0xhash");
  });
  it("tolerates empty/missing sides and nullish header fields", () => {
    const raw = sdkOrderBookToRawBook({ assetId: null, timestamp: null }, "999");
    assert.deepEqual(raw.bids, []);
    assert.deepEqual(raw.asks, []);
    assert.equal(raw.asset_id, "999"); // falls back to the tokenId
    assert.equal(raw.timestamp, undefined);
    assert.equal(raw.market, undefined);
  });
});

describe("sdkPriceHistoryToRaw", () => {
  it("maps SDK points to the {history:[{t,p}]} shape", () => {
    const raw = sdkPriceHistoryToRaw([
      { t: 1, p: 0.5 },
      { t: 2, p: 0.6 },
    ]);
    assert.deepEqual(raw, { history: [{ t: 1, p: 0.5 }, { t: 2, p: 0.6 }] });
  });
  it("handles empty / undefined input", () => {
    assert.deepEqual(sdkPriceHistoryToRaw([]), { history: [] });
    assert.deepEqual(sdkPriceHistoryToRaw(undefined), { history: [] });
  });
});

describe("SDK_INTERVALS", () => {
  it("maps every supported interval to a truthy enum value", () => {
    for (const k of ["1h", "6h", "1d", "1w", "max"]) {
      assert.ok(SDK_INTERVALS[k], `expected a mapping for ${k}`);
      assert.equal(typeof SDK_INTERVALS[k], "string");
    }
  });
  it("has NO '1m' (the client translates that to a startTs/endTs window)", () => {
    assert.equal(SDK_INTERVALS["1m"], undefined);
  });
});
