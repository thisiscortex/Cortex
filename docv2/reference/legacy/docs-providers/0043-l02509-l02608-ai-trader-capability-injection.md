## AI Trader capability injection

When AI Trader is installed, all seven local engines attach
`scripts/ai-trader-mcp/server.mjs` only when the current visible user message
names `dopamine-trading`, `dopamine-hyperliquid` or AI Trader.
`lib/trading-skill-activation.ts` strips hidden runtime memory before making
that decision. Claude supplies a per-spawn plugin override while preserving
approval hooks; Codex/Meta/Local supply per-client overrides that participate
in the app-server spawn identity. Returning to an ordinary turn disables the
plugin again, including resumed sessions and every permission mode.
Antigravity/Grok remove a stale app-owned AI Trader entry while holding their
host-wide configuration lock, then restore the exact original file; Kimi uses
per-session injection. The plugin safety migration runs at app startup and
again before named activation; unsafe or unrepairable cache entries stay disabled.
Codex auxiliary clients and Claude compaction default to trading-disabled.
The passive Dopamine launcher never opens or restarts Desktop on initialization,
discovery or health calls. Explicit chart work owns Desktop recovery.

Its server instructions make the product
capability explicit: inspect native status first, resolve/configure the user's
coin list, capture charts, let the current Cortex model analyze those images,
and trust only native/exchange readback. The tool path does not load the
runtime's legacy AI-provider clients or require their API key.

Coin configuration with `openCharts: true`, including the restored options
page's `Open charts` button, stores the selection in native product state without
creating legacy web tabs. Electron instead reuses the Dopamine-managed
TradingView MCP: it calls `tv_health_check`, uses the shared locked Desktop
recovery path when required, and assigns up to eight validated pairs to a
TradingView pane layout. It briefly polls `pane_list`; if TradingView retains
fewer panes, selected pairs take priority over optional BTC context. The client
keeps the available panes, then uses the MCP's corrected `layout_list`,
`tab_new`, and `chart_set_symbol` tools to open every remaining pair in a
separate Desktop tab. Only a tab-creation failure leaves an omitted pair and a
warning. This chart-control path starts neither the supervised
trading service nor an order workflow. A specific missing-Desktop result adds
an explicit installer button that reuses Dopamine's fixed official download;
other MCP errors do not expose that action. The session `capture_charts` tool uses
the same MCP client to capture each requested Desktop chart as a bounded JPEG,
deletes the MCP-generated source image, and restores the available pane view.

Real orders use `prepare_trade` followed by `execute_prepared_trade`. Preparing
has no exchange side effect; Electron main, rather than the MCP child, owns the
short-lived hashed token and deterministic risk plan. Execution requires that
one-use token plus the exact acknowledgement and is allowed only when the
current user message explicitly authorizes trading. An ambiguous submission
consumes the token and returns best-effort readback rather than allowing a blind
retry. The old direct `ai-trader-execute-trades` bridge action is disabled.

The retained `/ai-trader` dashboard has a separate inference path under
`lib/ai-trader-inference/`; it does not call an `Engine`, create a session, or
inherit normal-session MCP/skills/rules. Readiness probes install/auth state and
strict provider-reported model catalogs without generating a response. Claude,
Codex, and Grok then use version-pinned, isolated one-shot adapters with fixed
system instructions, exact output schemas, tools/MCP/memory/session persistence
disabled, bounded output/temp files, and process-group cancellation. Any tool
event, malformed/duplicate result, timeout, quota failure, stale snapshot, or
catalog mismatch becomes HOLD without a repair call. Provider child
environments exclude every Cortex native bridge token.

App Store Open currently restores the reviewed runtime options page to preserve
the established AI Trader UI. Its Trade Setting page has an authoritative source
selector plus raw OHLCV inclusion/source controls mounted near the visible
TradingView URL settings. API-key mode leaves the reviewed GPT
key/access-token/model controls and client behavior intact. Cortex CLI mode
selects the authenticated provider, strict live model, reasoning, timeout, and
disclosure from the same central `aiTraderInference` settings used by the
retained dashboard. It delegates trade decisions, quality checks, token
selection, chart ranking, and history analysis to isolated Claude, Codex, or
Grok structured calls. The utility bridge guards the reviewed manager's late
`loadAgent()` path in CLI mode, so stale API-key mode tokens cannot replace the
Cortex CLI adapter after startup. When a newer installed CLI version is
authenticated and has a live catalog but is not pinned, the reviewed-UI legacy
route runs the same strict one-shot Test fixture before the first inference and
verifies that version for the current launch. Cortex CLI keeps `side` to the
reviewed buy/sell values and represents no-trade/HOLD only with
`shouldOpen=false`; confidence is preserved but cannot trigger an order without
`shouldOpen=true`. Only the inference adapter changes: the reviewed utility
engine retains `Start Trading`, Ask AI, global
cron, job processing, place/close/cancel/TP-SL actions, and every downstream
trading/risk rule. Provider/model discovery is allowed to use its full bounded
probe budget rather than failing at the former page-level timeout.
If a real inference returns 401 or rejects the stored authentication token,
that evidence overrides Codex's file-presence-style login status and the
provider remains `signed_out` until a strict test succeeds. The reviewed
settings page can start Cortex's existing Codex sign-in session (browser OAuth,
or a one-time code when it falls back to device code), and validate the refreshed login without changing any job,
scheduler, exchange, or order state.

The retained one-shot dashboard path is therefore not the default product
window, but its provider adapters and strict catalogs also back the restored
page's bounded CLI inference adapter.

Antigravity authentication and live models remain visible, but the current
`agy` CLI is a stable `unsupported` inference capability because it cannot
guarantee one-shot structured output with tools disabled. Local LLM is not in
the native dashboard allowlist. Normal provider sessions continue to use the
existing fallback catalog behavior; only AI Trader's strict catalog path fails
closed when a provider catalog is unavailable.

