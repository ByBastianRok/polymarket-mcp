import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { PolymarketClient } from "../client.js";
import { registerCalibrationReport } from "./calibrationReport.js";
import { registerCalibrationSnapshot } from "./calibrationSnapshot.js";
import { registerDailyDigest } from "./dailyDigest.js";
import { registerFindArbitrage } from "./findArbitrage.js";
import { registerGetClosedPositions } from "./getClosedPositions.js";
import { registerGetEvents } from "./getEvents.js";
import { registerGetLeaderboard } from "./getLeaderboard.js";
import { registerGetMarket } from "./getMarket.js";
import { registerGetMarketHolders } from "./getMarketHolders.js";
import { registerGetOpenInterest } from "./getOpenInterest.js";
import { registerGetOrderbook } from "./getOrderbook.js";
import { registerGetPositions } from "./getPositions.js";
import { registerGetPriceHistory } from "./getPriceHistory.js";
import { registerGetQuote } from "./getQuote.js";
import { registerGetTrades } from "./getTrades.js";
import { registerGetUserActivity } from "./getUserActivity.js";
import { registerPaperClose } from "./paperClose.js";
import { registerPaperDelete } from "./paperDelete.js";
import { registerPaperOpen } from "./paperOpen.js";
import { registerPaperReset } from "./paperReset.js";
import { registerPaperStatus } from "./paperStatus.js";
import { registerSearchMarkets } from "./searchMarkets.js";
import { registerXray } from "./xray.js";

/** Register all Polymarket tools (13 read-only + 5 paper + 5 analytics/automation = 23). */
export function registerAllTools(server: McpServer, client: PolymarketClient): void {
  // Discovery / markets (Gamma)
  registerSearchMarkets(server, client);
  registerGetMarket(server, client);
  registerGetEvents(server, client);
  // Prices / order book (CLOB via the official @polymarket/client SDK)
  registerGetOrderbook(server, client);
  registerGetPriceHistory(server, client);
  registerGetQuote(server, client);
  // Trades & analytics (Data)
  registerGetTrades(server, client);
  registerGetOpenInterest(server, client);
  registerGetLeaderboard(server, client);
  // Wallets (Data)
  registerGetPositions(server, client);
  registerGetClosedPositions(server, client);
  registerGetUserActivity(server, client);
  registerGetMarketHolders(server, client);
  // Paper-trading lab (SIMULATED — writes a local ledger; no real money, no trades placed)
  registerPaperOpen(server, client);
  registerPaperStatus(server, client);
  registerPaperClose(server, client);
  registerPaperDelete(server, client);
  registerPaperReset(server, client);
  // Analytics & automation
  registerFindArbitrage(server, client);
  registerXray(server, client);
  registerCalibrationSnapshot(server, client);
  registerCalibrationReport(server, client);
  registerDailyDigest(server, client);
}
