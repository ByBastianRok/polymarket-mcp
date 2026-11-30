/** Unit tests for the pure calibration math (no IO): buckets, reliability curve, Brier, ECE. */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { brierScore, bucketIndex, ece, reliabilityCurve } from "../src/calibrationMath.js";

describe("bucketIndex", () => {
  it("maps probabilities to deciles, clamping p=1 into the top bucket", () => {
    assert.equal(bucketIndex(0), 0);
    assert.equal(bucketIndex(0.05), 0);
    assert.equal(bucketIndex(0.1), 1);
    assert.equal(bucketIndex(0.35), 3);
    assert.equal(bucketIndex(0.99), 9);
    assert.equal(bucketIndex(1), 9);
  });
});

describe("reliabilityCurve", () => {
  it("groups by decile and computes predicted vs observed", () => {
    const curve = reliabilityCurve([
      { prob: 0.32, outcome: 0 },
      { prob: 0.38, outcome: 1 },
      { prob: 0.72, outcome: 1 },
    ]);
    const b3 = curve.find((b) => b.bucket === 3)!;
    assert.equal(b3.n, 2);
    assert.equal(round(b3.predictedMean), 0.35);
    assert.equal(b3.observedFreq, 0.5);
    assert.equal(curve.find((b) => b.bucket === 7)!.observedFreq, 1);
  });
  it("omits empty buckets", () => {
    const curve = reliabilityCurve([{ prob: 0.5, outcome: 1 }]);
    assert.equal(curve.length, 1);
    assert.equal(curve[0]!.bucket, 5);
  });
});

describe("brierScore", () => {
  it("is the mean squared error, null when empty", () => {
    assert.equal(brierScore([]), null);
    assert.equal(round(brierScore([{ prob: 0.7, outcome: 1 }, { prob: 0.3, outcome: 0 }])!), 0.09);
    assert.equal(brierScore([{ prob: 0.5, outcome: 1 }])!, 0.25);
  });

  it("rejects an out-of-range probability from a stored snapshot", () => {
    const samples = [{ prob: 1.2, outcome: 0 as const }];
    assert.throws(() => brierScore(samples), /samples\[0\]\.p/);
    assert.throws(() => reliabilityCurve(samples), /samples\[0\]\.p/);
    assert.throws(() => ece(samples), /samples\[0\]\.p/);
  });
});

describe("ece", () => {
  it("is 0 for a perfectly-calibrated bin", () => {
    assert.equal(ece([{ prob: 0.5, outcome: 1 }, { prob: 0.5, outcome: 0 }]), 0);
  });
  it("is positive when over/under-confident", () => {
    assert.equal(round(ece([{ prob: 0.9, outcome: 0 }, { prob: 0.9, outcome: 0 }])!), 0.9);
  });
});

function round(n: number): number {
  return Math.round(n * 10000) / 10000;
}
