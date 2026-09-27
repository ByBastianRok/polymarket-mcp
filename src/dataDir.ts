import { fileURLToPath } from "node:url";

/**
 * Directory for the local JSON stores (paper ledger, calibration snapshots). Defaults to
 * <project>/data (relative to the compiled module, so cwd doesn't matter), overridable via
 * POLYMARKET_DATA_DIR so tests/evals can point at a throwaway dir instead of the user's real files.
 */
export function dataDir(): string {
  const env = process.env.POLYMARKET_DATA_DIR;
  if (env && env.trim().length > 0) return env;
  return fileURLToPath(new URL("../data/", import.meta.url));
}
