/**
 * Unit tests for the SIMULATED paper-trading lab — the store and the five tools that mutate it.
 *
 * These run offline. The tools' logic lives inside the `registerTool` callback, so each test grabs
 * that callback through a fake `server` and drives it with a stub client that only implements the
 * four methods the paper tools touch. Both JSON stores are redirected to a throwaway
 * POLYMARKET_DATA_DIR so a test run can never touch real simulated history.
 */

import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import type { PolymarketClient } from "../src/client.js";
import {
  DEFAULT_BANKROLL,
  emptyLedger,
  type Ledger,
  nextBetId,
  type PaperBet,
  readLedger,
  summarizeLedger,
  writeLedger,
} from "../src/paperStore.js";
import { registerPaperClose } from "../src/tools/paperClose.js";
import { registerPaperDelete } from "../src/tools/paperDelete.js";
import { registerPaperOpen } from "../src/tools/paperOpen.js";
import { registerPaperReset } from "../src/tools/paperReset.js";
import { registerPaperStatus } from "../src/tools/paperStatus.js";

const round = (n: number, digits = 2): number => Math.round(n * 10 ** digits) / 10 ** digits;

// --- harness -----------------------------------------------------------------------------------

interface ToolResult {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}
type Handler = (args: Record<string, unknown>) => Promise<ToolResult>;

/** Capture the callback a register* function hands to server.registerTool. */
function handlerOf(register: (server: never, client: never) => void, client: PolymarketClient): Handler {
  let captured: Handler | undefined;
  const server = {
    registerTool: (_name: string, _config: unknown, cb: Handler) => {
      captured = cb;
    },
  };
  register(server as never, client as never);
  assert.ok(captured, "the tool never called server.registerTool");
  return captured;
}

/** Mutable knobs for the stub client; each test sets what it needs. */
const stub = {
  ask: 0.5,
  bid: 0.5,
  mid: 0.5 as number | null,
  markets: new Map<string, Record<string, unknown>>(),
};

const client = {
  async resolveToken(sel: { tokenId?: string; slug?: string; outcome?: string }) {
    return {
      tokenId: sel.tokenId ?? `tok-${sel.slug ?? "x"}`,
      outcome: sel.outcome ?? "Yes",
      market: { slug: sel.slug ?? "", conditionId: `0x${sel.slug ?? "x"}` },
    };
  },
  // BUY side of the book = the bid (what you receive to sell); SELL side = the ask (what you pay).
  async getPrice(_tokenId: string, side: string) {
    return side === "BUY" ? stub.bid : stub.ask;
  },
  async getMidpoint() {
    return stub.mid;
  },
  async listMarkets(params: { condition_ids?: string }) {
    const m = stub.markets.get(params.condition_ids ?? "");
    return m ? [m] : [];
  },
} as unknown as PolymarketClient;

/** A raw Gamma market as the API returns it: array fields arrive as JSON strings. */
function closedMarket(conditionId: string, outcomes: string[], prices: string[]): Record<string, unknown> {
  return {
    conditionId,
    slug: `slug-${conditionId}`,
    question: `${conditionId}?`,
    outcomes: JSON.stringify(outcomes),
    outcomePrices: JSON.stringify(prices),
    clobTokenIds: JSON.stringify(outcomes.map((_, i) => `tok-${conditionId}-${i}`)),
    closed: true,
    active: false,
    acceptingOrders: false,
  };
}

function bet(over: Partial<PaperBet> = {}): PaperBet {
  return {
    id: "pb1-1000",
    openedAt: 1_750_000_000,
    slug: "a-market",
    conditionId: "0xc",
    tokenId: "tok-a",
    outcome: "Yes",
    category: "other",
    sizeUsdc: 50,
    entryPrice: 0.5125,
    entryMarketProb: 0.5,
    shares: 97.561,
    pEstimate: null,
    status: "open",
    exitPrice: null,
    resolvedAt: null,
    pnl: null,
    note: null,
    ...over,
  };
}

const seed = (ledger: Ledger): void => writeLedger(ledger);

let dir: string;
let prevDataDir: string | undefined;

before(() => {
  prevDataDir = process.env.POLYMARKET_DATA_DIR;
  dir = mkdtempSync(join(tmpdir(), "pm-paper-test-"));
  process.env.POLYMARKET_DATA_DIR = dir;
});

after(() => {
  if (prevDataDir === undefined) delete process.env.POLYMARKET_DATA_DIR;
  else process.env.POLYMARKET_DATA_DIR = prevDataDir;
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  stub.ask = 0.5;
  stub.bid = 0.5;
  stub.mid = 0.5;
  stub.markets.clear();
  seed(emptyLedger());
});

// --- store -------------------------------------------------------------------------------------

describe("paperStore", () => {
  it("round-trips a ledger through disk", () => {
    seed({ bankroll: 750, bets: [bet({ id: "pb7-77", note: "hi" })] });
    const back = readLedger();
    assert.equal(back.bankroll, 750);
    assert.equal(back.bets.length, 1);
    assert.equal(back.bets[0]?.id, "pb7-77");
    assert.equal(back.bets[0]?.note, "hi");
  });

  it("defaults to an empty ledger when no file exists", () => {
    rmSync(join(dir, "paper-ledger.json"), { force: true });
    const l = readLedger();
    assert.deepEqual(l, emptyLedger());
    assert.equal(l.bankroll, DEFAULT_BANKROLL);
  });

  it("preserves a corrupt ledger instead of silently wiping it", () => {
    writeFileSync(join(dir, "paper-ledger.json"), "{ not json at all");
    assert.throws(() => readLedger(), /corrupt/i);
    const backups = readdirSync(dir).filter((f) => f.includes(".corrupt-"));
    assert.equal(backups.length, 1, "the corrupt file should be moved aside, not deleted");
    assert.match(readFileSync(join(dir, backups[0]!), "utf8"), /not json/);
    rmSync(join(dir, backups[0]!), { force: true });
  });

  it("derives the next id from the highest number, not the array length", () => {
    const ledger = { bankroll: 1000, bets: [bet({ id: "pb9-1" }), bet({ id: "pb3-2" })] };
    assert.equal(nextBetId(ledger, 42), "pb10-42");
    assert.equal(nextBetId(emptyLedger(), 42), "pb1-42");
  });
});

describe("summarizeLedger", () => {
  it("splits staked capital into open vs resolved and scores only what resolved", () => {
    const s = summarizeLedger({
      bankroll: 1000,
      bets: [
        bet({ id: "a", status: "won", sizeUsdc: 50, pnl: 47.56 }),
        bet({ id: "b", status: "lost", sizeUsdc: 30, pnl: -30 }),
        bet({ id: "c", status: "closed", sizeUsdc: 20, pnl: -8.29 }),
        bet({ id: "d", status: "open", sizeUsdc: 25 }),
      ],
    });
    assert.equal(s.won, 1);
    assert.equal(s.lost, 1);
    assert.equal(s.closed, 1);
    assert.equal(s.openCount, 1);
    assert.equal(s.resolvedCount, 3);
    assert.equal(s.totalStaked, 125);
    assert.equal(s.openStaked, 25);
    assert.equal(s.resolvedStaked, 100);
    assert.equal(s.realizedPnl, 9.27);
    assert.equal(s.bankroll, 1009.27);
    // Open stakes are committed, so they don't count as spendable.
    assert.equal(s.availableBankroll, 984.27);
    // ROI is on resolved capital only, not on the open stake.
    assert.equal(s.roiPct, 9.27);
    assert.equal(s.hitRate, 50);
  });

  it("reports null ROI and hit rate before anything resolves", () => {
    const s = summarizeLedger({ bankroll: 1000, bets: [bet({ status: "open", sizeUsdc: 10 })] });
    assert.equal(s.roiPct, null);
    assert.equal(s.hitRate, null);
    assert.equal(s.realizedPnl, 0);
    assert.equal(s.availableBankroll, 990);
  });

  it("excludes manually closed bets from the hit rate", () => {
    const s = summarizeLedger({ bankroll: 1000, bets: [bet({ status: "closed", pnl: -5 })] });
    assert.equal(s.hitRate, null, "a manual close is neither a win nor a loss");
    assert.equal(s.resolvedCount, 1);
  });
});

// --- tools -------------------------------------------------------------------------------------

describe("paper_open", () => {
  const open = handlerOf(registerPaperOpen, client);

  it("fills at the ask plus the taker fee and appends the bet", async () => {
    stub.ask = 0.6;
    const r = await open({ slug: "m1", outcome: "Yes", size_usdc: 100, category: "crypto", response_format: "json" });
    assert.equal(r.isError ?? false, false);
    const b = r.structuredContent?.bet as Record<string, unknown>;
    // crypto taker fee is 1.75c/share on top of the ask.
    assert.equal(b.entryPrice, 0.6175);
    assert.equal(b.shares, round(100 / 0.6175, 4));
    assert.equal(b.status, "open");
    assert.equal(readLedger().bets.length, 1);
  });

  it("records the mid as the market's own probability at entry, for a fair Brier baseline", async () => {
    stub.ask = 0.62;
    stub.mid = 0.6;
    await open({ slug: "m1", outcome: "Yes", size_usdc: 10, category: "other", response_format: "json" });
    assert.equal(readLedger().bets[0]?.entryMarketProb, 0.6);
  });

  it("rejects a stake larger than the available virtual bankroll", async () => {
    seed({ bankroll: 500, bets: [] });
    const ok = await open({ slug: "m1", outcome: "Yes", size_usdc: 400, category: "other", response_format: "json" });
    assert.equal(ok.isError ?? false, false);

    // $400 is already committed, so only $100 is left.
    const bad = await open({ slug: "m2", outcome: "Yes", size_usdc: 150, category: "other", response_format: "json" });
    assert.equal(bad.isError, true);
    assert.match(bad.content[0]!.text, /exceeds the available virtual bankroll/);
    assert.equal(readLedger().bets.length, 1, "the rejected bet must not be recorded");
  });
});

describe("paper_status", () => {
  const status = handlerOf(registerPaperStatus, client);

  it("scores settled markets, tallies P&L and compares Brier against the market", async () => {
    seed({
      bankroll: 1000,
      bets: [
        bet({ id: "pb1-1", conditionId: "0xwon", outcome: "Yes", sizeUsdc: 50, shares: 97.561, pEstimate: 0.6, entryMarketProb: 0.5 }),
        bet({ id: "pb2-2", conditionId: "0xlost", outcome: "No", sizeUsdc: 30, shares: 48.583, pEstimate: 0.55, entryMarketProb: 0.6 }),
      ],
    });
    stub.markets.set("0xwon", closedMarket("0xwon", ["Yes", "No"], ["0.995", "0.005"]));
    stub.markets.set("0xlost", closedMarket("0xlost", ["Yes", "No"], ["0.995", "0.005"]));

    const r = await status({ response_format: "json" });
    const sc = r.structuredContent as Record<string, unknown>;

    // Each bet's pnl is rounded when it settles, and the total is rounded again — so the naive
    // sum (47.56 - 30 = 17.560000000000002 in binary floating point) is NOT what we should see.
    const expectedRealized = round(round(97.561 - 50, 2) - 30, 2);
    assert.equal(expectedRealized, 17.56);
    assert.equal(sc.resolvedCount, 2);
    assert.equal(sc.openCount, 0);
    assert.equal(sc.realizedPnl, expectedRealized);
    assert.equal(sc.hitRate, 50);
    assert.equal(sc.bankroll, round(1000 + expectedRealized, 2));
    // Our estimates (0.6 on a win, 0.55 on a loss) vs the market's mids (0.5, 0.6).
    assert.equal(sc.ourBrier, round((0.16 + 0.55 ** 2) / 2, 4));
    assert.equal(sc.marketBrier, round((0.25 + 0.36) / 2, 4));

    // The resolution is persisted, not just reported.
    const after = readLedger().bets;
    assert.equal(after[0]?.status, "won");
    assert.equal(after[1]?.status, "lost");
    assert.ok(after[0]?.resolvedAt);
  });

  it("leaves a bet open when its market has not closed yet, marking it at bid minus fee", async () => {
    seed({ bankroll: 1000, bets: [bet({ conditionId: "0xopen", sizeUsdc: 50, shares: 97.561, category: "sports" })] });
    stub.bid = 0.6;

    const r = await status({ response_format: "json" });
    const sc = r.structuredContent as Record<string, unknown>;
    assert.equal(sc.openCount, 1);
    assert.equal(sc.resolvedCount, 0);
    assert.equal(sc.roiPct, null);

    const row = (sc.bets as Array<Record<string, unknown>>)[0]!;
    assert.equal(row.status, "open");
    assert.equal(row.markPrice, 0.5875, "sports fee is 1.25c/share off the bid");
    assert.equal(sc.unrealizedPnl, round(97.561 * 0.5875 - 50, 2));
  });
});

describe("paper_close", () => {
  const close = handlerOf(registerPaperClose, client);

  it("sells at the bid minus the taker fee and books the P&L", async () => {
    seed({ bankroll: 1000, bets: [bet({ id: "pb1-1", sizeUsdc: 50, shares: 97.561, category: "other" })] });
    stub.bid = 0.7;

    const r = await close({ id: "pb1-1", response_format: "json" });
    assert.equal(r.isError ?? false, false);
    const b = r.structuredContent?.bet as Record<string, unknown>;
    const exit = round(0.7 - 0.0125, 4);
    assert.equal(b.markPrice, exit);
    assert.equal(b.status, "closed");
    assert.equal(b.pnl, round(round(97.561 * exit, 2) - 50, 2));
    // paper_close's bankroll must agree with the shared summarizer.
    assert.equal(r.structuredContent?.bankroll, summarizeLedger(readLedger()).bankroll);
  });

  it("refuses an unknown id and a bet that is not open", async () => {
    seed({ bankroll: 1000, bets: [bet({ id: "pb1-1", status: "won", pnl: 10 })] });
    const missing = await close({ id: "nope", response_format: "json" });
    assert.equal(missing.isError, true);
    assert.match(missing.content[0]!.text, /No paper bet with id/);

    const settled = await close({ id: "pb1-1", response_format: "json" });
    assert.equal(settled.isError, true);
    assert.match(settled.content[0]!.text, /is not open/);
  });
});

describe("paper_delete", () => {
  const del = handlerOf(registerPaperDelete, client);

  it("removes a bet of any status and stops counting it", async () => {
    seed({
      bankroll: 1000,
      bets: [bet({ id: "pb1-1", status: "won", sizeUsdc: 50, pnl: 47.56 }), bet({ id: "pb2-2", status: "open", sizeUsdc: 25 })],
    });
    const r = await del({ id: "pb1-1", response_format: "json" });
    assert.equal(r.isError ?? false, false);
    assert.equal((r.structuredContent?.bet as Record<string, unknown>).id, "pb1-1");
    // The won bet's P&L is gone from the totals — deleting rewrites history.
    assert.equal(r.structuredContent?.bankroll, 1000);

    const left = readLedger().bets;
    assert.equal(left.length, 1);
    assert.equal(left[0]?.id, "pb2-2");
  });

  it("404s on an unknown id and on a second delete", async () => {
    seed({ bankroll: 1000, bets: [bet({ id: "pb1-1" })] });
    assert.equal((await del({ id: "pb1-1", response_format: "json" })).isError ?? false, false);

    const again = await del({ id: "pb1-1", response_format: "json" });
    assert.equal(again.isError, true);
    assert.match(again.content[0]!.text, /No paper bet with id/);
  });
});

describe("paper_reset", () => {
  const reset = handlerOf(registerPaperReset, client);

  it("refuses to wipe the ledger without confirm=true", async () => {
    seed({ bankroll: 1000, bets: [bet()] });
    const r = await reset({ response_format: "json" });
    assert.equal(r.isError, true);
    assert.match(r.content[0]!.text, /confirm=true/);
    assert.equal(readLedger().bets.length, 1, "the ledger must survive a rejected reset");
  });

  it("clears every bet and sets the requested bankroll", async () => {
    seed({ bankroll: 1000, bets: [bet({ id: "a" }), bet({ id: "b", status: "won", pnl: 5 })] });
    const r = await reset({ confirm: true, bankroll: 500, response_format: "json" });
    assert.equal(r.isError ?? false, false);
    assert.equal(r.structuredContent?.deletedCount, 2);
    assert.equal(r.structuredContent?.bankroll, 500);
    assert.deepEqual(readLedger(), emptyLedger(500));
  });

  it("falls back to the default bankroll when none is given", async () => {
    seed({ bankroll: 250, bets: [] });
    await reset({ confirm: true, response_format: "json" });
    assert.equal(readLedger().bankroll, DEFAULT_BANKROLL);
  });
});
