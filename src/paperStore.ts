/**
 * Local paper-trading ledger — the ONLY place this server writes to disk (besides calibration). It
 * stores SIMULATED bets (zero real money, no trade is ever placed) in `<dataDir>/paper-ledger.json`.
 *
 * Writes are atomic (temp file + rename) and a corrupt ledger is preserved (moved aside) rather than
 * silently overwritten with an empty one — losing simulated history should never be silent.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir } from "./dataDir.js";
import { round } from "./format.js";

export interface PaperBet {
  id: string;
  openedAt: number; // epoch seconds
  slug: string;
  conditionId: string;
  tokenId: string;
  outcome: string;
  category: string;
  sizeUsdc: number;
  entryPrice: number; // executable ask incl. fee (cost per share)
  entryMarketProb: number | null; // market implied prob (mid) at entry — fair Brier baseline
  shares: number;
  pEstimate: number | null; // our probability estimate, for Brier
  status: "open" | "won" | "lost" | "closed";
  exitPrice: number | null; // for a manual close
  resolvedAt: number | null;
  pnl: number | null; // realized once won/lost/closed
  note: string | null;
}

export interface Ledger {
  bankroll: number; // virtual starting bankroll
  bets: PaperBet[];
}

export const DEFAULT_BANKROLL = 1000;

/** A fresh, empty ledger — the shape used both for a missing file and for `paper_reset`. */
export function emptyLedger(bankroll: number = DEFAULT_BANKROLL): Ledger {
  return { bankroll, bets: [] };
}

function ledgerPath(): string {
  return join(dataDir(), "paper-ledger.json");
}

export function readLedger(): Ledger {
  const path = ledgerPath();
  if (!existsSync(path)) return emptyLedger();

  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (err) {
    throw new Error(
      `Cannot read paper ledger at ${path}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  try {
    const raw = JSON.parse(text) as Partial<Ledger>;
    return {
      bankroll: typeof raw.bankroll === "number" ? raw.bankroll : DEFAULT_BANKROLL,
      bets: Array.isArray(raw.bets) ? (raw.bets as PaperBet[]) : [],
    };
  } catch (err) {
    // Never silently wipe simulated history: move the corrupt file aside and surface the error.
    const backup = `${path}.corrupt-${Date.now()}`;
    try {
      renameSync(path, backup);
    } catch {
      /* best effort — still throw below */
    }
    throw new Error(
      `Paper ledger at ${path} is corrupt and was moved to ${backup} (not overwritten). ` +
        `Fix or delete the backup to recover. Original error: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export function writeLedger(ledger: Ledger): void {
  mkdirSync(dataDir(), { recursive: true });
  const path = ledgerPath();
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(ledger, null, 2));
  renameSync(tmp, path); // atomic on the same filesystem — no truncated file if we crash mid-write
}

/**
 * Next bet id, based on the highest existing numeric id (not the array length) so ids stay unique
 * even after bets are deleted.
 */
export function nextBetId(ledger: Ledger, nowSec: number): string {
  const maxNum = ledger.bets.reduce((m, b) => {
    const n = Number(/^pb(\d+)/.exec(b.id)?.[1]);
    return Number.isFinite(n) && n > m ? n : m;
  }, 0);
  return `pb${maxNum + 1}-${nowSec}`;
}

/**
 * Serializes ledger read-modify-write sequences within this process.
 *
 * Individual writes are atomic (temp file + rename), but a tool handler reads the ledger, awaits
 * the network, then writes it back — so two concurrent handlers could both read the same state and
 * the second write would silently drop the first one's bet. MCP handlers can interleave freely, so
 * that race is real. The chain below never wedges: `then(fn, fn)` runs the next job whether the
 * previous one resolved or rejected, and the stored link swallows both outcomes, so a thrown
 * handler can't deadlock every later call. Release is implicit — there is no lock to leak.
 *
 * In-process only: it does not guard against a second server instance sharing the same data dir.
 */
let ledgerChain: Promise<unknown> = Promise.resolve();

export function withLedgerLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = ledgerChain.then(fn, fn);
  ledgerChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** Totals derived from a ledger. Money is rounded to cents; counts are exact. */
export interface LedgerSummary {
  openCount: number;
  resolvedCount: number;
  won: number;
  lost: number;
  closed: number;
  totalStaked: number;
  openStaked: number;
  resolvedStaked: number;
  realizedPnl: number;
  bankroll: number;
  /** Bankroll not tied up in still-open stakes — what `paper_open` may commit. */
  availableBankroll: number;
  roiPct: number | null;
  hitRate: number | null;
}

/**
 * Single source of truth for ledger totals — pure, no IO, so callers can use it inside a lock
 * without re-entrancy. `paper_status`, `paper_close` and `daily_digest` each used to compute a
 * subset of this inline; their outputs must stay byte-identical, which is why the rounding ORDER
 * below matters: money is rounded to cents FIRST, then bankroll/availableBankroll/roiPct are
 * derived from those already-rounded values (exactly what the inline code did).
 */
export function summarizeLedger(ledger: Ledger): LedgerSummary {
  let won = 0;
  let lost = 0;
  let closed = 0;
  let totalStaked = 0;
  let openStaked = 0;
  let resolvedStaked = 0;
  let realizedPnl = 0;

  for (const bet of ledger.bets) {
    totalStaked += bet.sizeUsdc;
    if (bet.status === "open") {
      openStaked += bet.sizeUsdc;
      continue;
    }
    realizedPnl += bet.pnl ?? 0;
    resolvedStaked += bet.sizeUsdc;
    if (bet.status === "won") won++;
    else if (bet.status === "lost") lost++;
    else if (bet.status === "closed") closed++;
  }

  const hitRate = won + lost > 0 ? round((won / (won + lost)) * 100, 1) : null;
  realizedPnl = round(realizedPnl, 2);
  totalStaked = round(totalStaked, 2);
  openStaked = round(openStaked, 2);
  resolvedStaked = round(resolvedStaked, 2);
  // ROI on CLOSED capital only — open stakes aren't realized yet.
  const roiPct = resolvedStaked > 0 ? round((realizedPnl / resolvedStaked) * 100, 2) : null;
  const bankroll = round(ledger.bankroll + realizedPnl, 2);

  return {
    openCount: ledger.bets.length - won - lost - closed,
    resolvedCount: won + lost + closed,
    won,
    lost,
    closed,
    totalStaked,
    openStaked,
    resolvedStaked,
    realizedPnl,
    bankroll,
    availableBankroll: round(bankroll - openStaked, 2),
    roiPct,
    hitRate,
  };
}
