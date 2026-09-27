/** Unit tests for the pure arbitrage math (no IO): basket edge + depth-walked executable size. */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { edgePctOfCost, executableSets, grossEdge, netEdge } from "../src/arbMath.js";

describe("grossEdge / netEdge", () => {
  it("gross edge is 1 − Σ asks", () => {
    assert.equal(round(grossEdge([0.4, 0.55])), 0.05);
    assert.equal(grossEdge([0.5, 0.5]), 0);
    assert.equal(round(grossEdge([0.6, 0.5])), -0.1);
  });
  it("net edge subtracts the per-leg taker fee", () => {
    assert.equal(round(netEdge([0.4, 0.55], 0.0125)), 0.025); // 0.05 − 2×0.0125
    assert.equal(round(netEdge([0.4, 0.55], 0)), 0.05); // geopolitics free
  });
});

describe("edgePctOfCost", () => {
  it("is edge / cost as a percent, 0 when cost ≤ 0", () => {
    assert.equal(round(edgePctOfCost(0.05, 0.95)), 5.2632);
    assert.equal(edgePctOfCost(0.05, 0), 0);
  });
});

describe("executableSets", () => {
  it("walks one level per leg and reports gross/net profit", () => {
    const r = executableSets([[{ price: 0.45, size: 100 }], [{ price: 0.5, size: 100 }]], 0);
    assert.equal(r.sets, 100);
    assert.equal(r.notionalUsd, 95);
    assert.equal(r.grossProfitUsd, 5);
    assert.equal(r.netProfitUsd, 5);
  });
  it("subtracts fees from the net", () => {
    const r = executableSets([[{ price: 0.45, size: 100 }], [{ price: 0.5, size: 100 }]], 0.0125);
    assert.equal(r.grossProfitUsd, 5);
    assert.equal(r.netProfitUsd, 2.5); // 5 − 100×2×0.0125
  });
  it("stops at the shallowest leg (bottleneck)", () => {
    const r = executableSets([[{ price: 0.4, size: 30 }], [{ price: 0.5, size: 100 }]], 0);
    assert.equal(r.sets, 30);
    assert.equal(r.grossProfitUsd, 3);
    assert.equal(r.bottleneckLeg, 0);
  });
  it("walks up multiple levels while still profitable", () => {
    const r = executableSets(
      [
        [
          { price: 0.4, size: 50 },
          { price: 0.48, size: 50 },
        ],
        [{ price: 0.5, size: 100 }],
      ],
      0,
    );
    assert.equal(r.sets, 100);
    assert.equal(r.grossProfitUsd, 6); // 50@0.90 + 50@0.98 → cost 94, redeem 100
  });
  it("buys nothing when there is no edge", () => {
    const r = executableSets([[{ price: 0.6, size: 100 }], [{ price: 0.5, size: 100 }]], 0);
    assert.equal(r.sets, 0);
    assert.equal(r.grossProfitUsd, 0);
  });
});

function round(n: number): number {
  return Math.round(n * 10000) / 10000;
}
