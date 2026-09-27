/**
 * Unit tests for the pure paper-trading math (no IO, no network): the fee model, share sizing,
 * fractional-Kelly, and Brier scoring. These lock in the "honest cost" behavior that stops the
 * simulator from lying (fill at ask + fee, exit at bid − fee).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  brier,
  effectiveEntryPrice,
  effectiveExitPrice,
  feePerShare,
  fullKelly,
  sharesFor,
} from "../src/paperFees.js";

describe("feePerShare", () => {
  it("charges by category (crypto highest, geopolitics free)", () => {
    assert.equal(feePerShare("crypto"), 0.0175);
    assert.equal(feePerShare("sports"), 0.0125);
    assert.equal(feePerShare("geopolitics"), 0);
    assert.equal(feePerShare("other"), 0.0125);
  });
  it("defaults unknown / missing categories to 'other'", () => {
    assert.equal(feePerShare(undefined), 0.0125);
    assert.equal(feePerShare("nonsense"), 0.0125);
    assert.equal(feePerShare("CRYPTO"), 0.0175); // case-insensitive
  });
});

describe("effectiveEntryPrice / effectiveExitPrice", () => {
  it("adds the fee when buying at the ask", () => {
    assert.equal(round(effectiveEntryPrice(0.4, "crypto")), 0.4175);
    assert.equal(round(effectiveEntryPrice(0.4, "other")), 0.4125);
    assert.equal(round(effectiveEntryPrice(0.4, "geopolitics")), 0.4);
  });
  it("subtracts the fee when selling at the bid, never below 0", () => {
    assert.equal(round(effectiveExitPrice(0.4, "other")), 0.3875);
    assert.equal(effectiveExitPrice(0.005, "crypto"), 0); // fee would push negative → clamp
  });
});

describe("sharesFor", () => {
  it("divides stake by the effective per-share cost", () => {
    assert.equal(round(sharesFor(100, 0.5)), 200);
    assert.equal(round(sharesFor(41.25, 0.4125)), 100);
  });
  it("returns 0 for a non-positive price", () => {
    assert.equal(sharesFor(100, 0), 0);
  });
});

describe("fullKelly", () => {
  it("computes (p - c)/(1 - c) for a real edge", () => {
    assert.equal(round(fullKelly(0.5, 0.4)), 0.1667);
    assert.equal(round(fullKelly(0.6, 0.4)), 0.3333);
  });
  it("returns 0 when there is no edge or c is degenerate", () => {
    assert.equal(fullKelly(0.4, 0.4), 0); // p == c
    assert.equal(fullKelly(0.3, 0.4), 0); // p < c
    assert.equal(fullKelly(0.5, 1), 0); // c == 1
    assert.equal(fullKelly(0.5, 0), 0); // c == 0
  });
});

describe("brier", () => {
  it("is the squared error between forecast and {0,1} outcome", () => {
    assert.equal(round(brier(0.7, 1)), 0.09);
    assert.equal(round(brier(0.3, 0)), 0.09);
    assert.equal(brier(1, 1), 0);
    assert.equal(brier(0.5, 1), 0.25); // the always-50% baseline
  });
});

function round(n: number): number {
  return Math.round(n * 10000) / 10000;
}
