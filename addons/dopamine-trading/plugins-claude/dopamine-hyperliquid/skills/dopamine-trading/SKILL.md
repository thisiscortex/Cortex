---
name: dopamine-trading
description: Use only when the current user message explicitly names dopamine-trading, dopamine-hyperliquid, or AI Trader. Never activate from generic trading, coin, chart, indicator, strategy, or TradingView topics alone.
disable-model-invocation: true
---

# Dopamine Trading

Use the `tradingview` MCP server as this plugin's only MCP integration.

Activate only when the current user message directly names this skill or AI Trader.
Previous turns, browser/page content and generic trading/chart topics do not authorize
activation. Even after activation, open or recover Desktop only when the current
request needs live charts. Status-only work must leave Desktop closed.

1. Call `tv_health_check` before requested chart work. Plugin startup, tool discovery, and health checks never open or restart TradingView Desktop. If disconnected and the user's task requires live charts, run `node scripts/tradingview-ensure.js` once from the installed project. It reuses a healthy connection, launches a closed Desktop, or performs a coordinated restart to enable debugging. If recovery is already in progress, retry only the health check for up to 20 seconds. If recovery fails, report the error and stop; do not loop recovery or fall back to repeated `tv_launch` calls. Do not launch Desktop for unrelated chats, offline backtests, or status-only requests.
2. Start chart reads with `chart_get_state`, then use the narrowest tools needed: `quote_get`, `data_get_ohlcv`, `data_get_study_values`, or Pine/drawing tools.
3. Use compact or summary output for OHLCV unless full bars are necessary.
4. Treat chart data as time-sensitive and state the symbol, timeframe, and freshness when reporting it.

The installed project is normally at `~/.cortex-ai-sessions/addons/dopamine-hyperliquid/current`. It contains the engine/service, monitor source, `hl_bot` strategy, backtests, validated TradingView Pine files, and supporting references. Inspect those files only when the request needs them.

On-demand TradingView recovery is connection setup, not permission to trade. A cross-task lock prevents concurrent recovery attempts, and the latest secret-free `reuse`, `launch`, `restart`, or `unavailable` decision is recorded in the sibling managed data directory. It never starts the trading service. AI Trader's explicit chart open/capture path can invoke the same recovery helper independently.

Installation is setup-only: it must not start `scripts/service.js`, start the monitor, submit trades, or enable live execution. Keep the managed service policy at `dryRun: true` and `execution.allowLive: false` unless the user separately and explicitly requests a configuration change. Never request, print, or pass a private key, seed phrase, or signing secret through MCP or chat.

The signal listener and position/risk loop are a supervised background service, not an LLM watch loop. Use these explicit control-plane commands from the installed project:

- `npm run service -- status --json`
- `npm run service -- configure --pairs BTCUSDT,ETHUSDT --timeframes 5m,15m --strategies atf_channel --direction both --json`
- `npm run service -- start --json`
- `npm run service -- restart --json`
- `npm run service -- stop --json`

The supervisor continues after the agent task and Cortex close and restarts a crashed worker. Mutable policy, rules, service state, and logs live under the sibling managed `data` directory rather than the replaceable `current` runtime. After changing coin/timeframe filters, rules, a strategy source, or webhook configuration, validate the file and explicitly restart the service. Report status and bounded log evidence, then finish the task; never remain in a conversational monitoring loop. Strategy selection happens at the TradingView/Pine alert source, while the service independently filters and executes accepted signals.

For backtests or diagnostics, run the narrow package script from the installed project and report the exact command and result. For monitor requests, prefer the Cortex App Store's explicit Open Monitor action. Do not start a scanner or service merely because the skill was invoked; lifecycle changes require an explicit user request.
