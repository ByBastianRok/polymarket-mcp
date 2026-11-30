/**
 * Pure calibration math (no IO). Measures whether probabilities are honest: of everything priced at
 * X%, does the event happen X% of the time? All `prob` values are 0-1; `outcome` is 0 or 1.
 */

import {
  brierScore as scoreBrier,
  calibrationCurve,
  expectedCalibrationError,
} from "forecast-calibration-kit";

export const BUCKET_COUNT = 10;

/** Which decile bucket a probability falls in (p=1.0 → bucket 9). */
export function bucketIndex(p: number): number {
  const i = Math.floor(p * BUCKET_COUNT);
  return i < 0 ? 0 : i >= BUCKET_COUNT ? BUCKET_COUNT - 1 : i;
}

/** Human label for a bucket, e.g. bucket 3 → "[0.30,0.40)". */
export function bucketLabel(i: number): string {
  const lo = (i / BUCKET_COUNT).toFixed(2);
  const hi = ((i + 1) / BUCKET_COUNT).toFixed(2);
  return i === BUCKET_COUNT - 1 ? `[${lo},1.00]` : `[${lo},${hi})`;
}

export interface Resolved {
  prob: number;
  outcome: 0 | 1;
}

export interface ReliabilityBin {
  bucket: number;
  label: string;
  n: number;
  predictedMean: number; // mean forecast in the bin
  observedFreq: number; // fraction that resolved to 1
}

const toSamples = (resolved: Resolved[]) => resolved.map(({ prob, outcome }) => ({ p: prob, outcome }));

/** Group resolved forecasts by decile and compute predicted-vs-observed per bucket. */
export function reliabilityCurve(resolved: Resolved[]): ReliabilityBin[] {
  if (resolved.length === 0) return [];
  return calibrationCurve(toSamples(resolved), { bins: BUCKET_COUNT }).map((bin) => {
    const bucket = bucketIndex(bin.binMidpoint);
    return {
      bucket,
      label: bucketLabel(bucket),
      n: bin.count,
      predictedMean: bin.meanPredicted,
      observedFreq: bin.observedFrequency,
    };
  });
}

/** Brier score = mean((prob − outcome)²), 0 perfect … 0.25 = always-"50%", null if empty. */
export function brierScore(resolved: Resolved[]): number | null {
  return resolved.length === 0 ? null : scoreBrier(toSamples(resolved));
}

/** Expected Calibration Error = Σ (n_b/N)·|observed − predicted| over non-empty buckets, null if empty. */
export function ece(resolved: Resolved[]): number | null {
  return resolved.length === 0 ? null : expectedCalibrationError(toSamples(resolved), { bins: BUCKET_COUNT });
}
