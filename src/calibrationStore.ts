/**
 * Local calibration store — records snapshots of markets' implied probabilities so that, once they
 * resolve, we can measure whether the market (and our reads) were well-calibrated. Forward-only, no
 * real money. Persists to `<dataDir>/calibration.json`.
 *
 * Writes are atomic (temp file + rename) and a corrupt store is preserved (moved aside) rather than
 * silently overwritten with an empty one.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir } from "./dataDir.js";

export interface CalibrationSnapshot {
  id: string;
  snappedAt: number; // epoch seconds
  conditionId: string;
  tokenId: string;
  outcome: string;
  slug: string;
  question: string;
  prob: number; // implied probability 0-1 at snapshot time
  bucket: number; // decile bucket 0-9
  resolved: boolean;
  observed: 0 | 1 | null;
  resolvedAt: number | null;
}

export interface CalibrationFile {
  snapshots: CalibrationSnapshot[];
}

function calibrationPath(): string {
  return join(dataDir(), "calibration.json");
}

export function readCalibration(): CalibrationFile {
  const path = calibrationPath();
  if (!existsSync(path)) return { snapshots: [] };

  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (err) {
    throw new Error(
      `Cannot read calibration store at ${path}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  try {
    const raw = JSON.parse(text) as Partial<CalibrationFile>;
    return { snapshots: Array.isArray(raw.snapshots) ? (raw.snapshots as CalibrationSnapshot[]) : [] };
  } catch (err) {
    const backup = `${path}.corrupt-${Date.now()}`;
    try {
      renameSync(path, backup);
    } catch {
      /* best effort */
    }
    throw new Error(
      `Calibration store at ${path} is corrupt and was moved to ${backup} (not overwritten). ` +
        `Original error: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export function writeCalibration(file: CalibrationFile): void {
  mkdirSync(dataDir(), { recursive: true });
  const path = calibrationPath();
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(file, null, 2));
  renameSync(tmp, path); // atomic on the same filesystem
}

/**
 * Serializes calibration read-modify-write sequences within this process — same reasoning (and the
 * same never-wedging chain) as `withLedgerLock` in paperStore.ts. In-process only.
 */
let calibrationChain: Promise<unknown> = Promise.resolve();

export function withCalibrationLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = calibrationChain.then(fn, fn);
  calibrationChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** Next snapshot id, based on the highest existing numeric id (not the array length). */
export function nextSnapId(file: CalibrationFile, nowSec: number): string {
  const maxNum = file.snapshots.reduce((m, s) => {
    const n = Number(/^cs(\d+)/.exec(s.id)?.[1]);
    return Number.isFinite(n) && n > m ? n : m;
  }, 0);
  return `cs${maxNum + 1}-${nowSec}`;
}
