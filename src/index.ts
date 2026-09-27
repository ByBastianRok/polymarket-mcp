#!/usr/bin/env node
/**
 * Polymarket MCP server (read-only).
 *
 * Exposes 23 tools over stdio: 13 read-only queries over Polymarket's public APIs, 5 SIMULATED
 * paper-trading tools (a local ledger — no real money, no order is ever placed), and 5 analytics/
 * automation tools. The CLOB reads go through the official @polymarket/client SDK (public read-only
 * client); Gamma and Data go over native fetch:
 *   - polymarket_search_markets       (Gamma)
 *   - polymarket_get_market           (Gamma)
 *   - polymarket_get_events           (Gamma)
 *   - polymarket_get_orderbook        (CLOB / SDK)
 *   - polymarket_get_price_history    (CLOB / SDK)
 *   - polymarket_get_quote            (CLOB / SDK)
 *   - polymarket_get_trades           (Data)
 *   - polymarket_get_open_interest    (Data)
 *   - polymarket_get_leaderboard      (Data)
 *   - polymarket_get_positions        (Data)
 *   - polymarket_get_closed_positions (Data)
 *   - polymarket_get_user_activity    (Data)
 *   - polymarket_get_market_holders   (Data)
 *   - polymarket_paper_open/status/close/delete/reset (SIMULATED — local ledger, no real money)
 *   - polymarket_find_arbitrage / xray / calibration_snapshot / calibration_report / daily_digest
 *
 * No API keys, no wallet libraries, no authenticated/order-placement endpoints.
 * stdio servers must not write to stdout — all logging goes to stderr.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { PolymarketClient } from "./client.js";
import { SERVER_NAME, SERVER_VERSION } from "./constants.js";
import { registerAllTools } from "./tools/index.js";

async function main(): Promise<void> {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
  const client = new PolymarketClient();

  registerAllTools(server, client);

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`${SERVER_NAME} v${SERVER_VERSION} running on stdio (read-only)`);
}

main().catch((error: unknown) => {
  console.error("Fatal error starting Polymarket MCP server:", error);
  process.exit(1);
});
