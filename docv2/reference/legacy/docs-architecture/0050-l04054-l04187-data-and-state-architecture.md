## Data and state architecture

There are four broad persisted state owners:

- Provider-owned state: Claude, Codex, Antigravity, Grok, and Claude Desktop
  transcript/auth directories under the user's home.
- Cortex mutable state: settings, goals, approvals, uploads, local harness,
  recordings, logs, Knowledge Graph vault, and sidecar state under
  `CORTEX_PROJECT_DIR`.
- Electron user data: the native browser Chromium partition plus bounded
  history/action-recording JSON under `app.getPath('userData')`.
- Cortex extension storage: imported/runtime extension copies under
  `CORTEX_INTERNAL_BROWSER_DIR/extensions`, which can be relocated independently
  from Chromium/browser history state.

AI Trader is a product-scoped Electron app owned by
`electron/ai-trader-main.js`. App Store Open copies the reviewed upstream
`options.html` into `app.getPath('userData')/ai-trader-native-ui/` and loads
it as a normal local file in a dedicated `BrowserWindow`. The established UI
therefore remains a separate page and never uses a `chrome-extension://`
origin. `electron/ai-trader-native-bootstrap.js` maps the page's required
storage/runtime shapes onto sender-bound preload IPC; local state is written
atomically with mode `0600` to
`app.getPath('userData')/ai-trader-native-storage.json`. Reviewed job and chart
history images are written as mode-`0600` files under the mode-`0700`
`app.getPath('userData')/ai-trader-screenshots/` directory; the user never has
to select a filesystem folder.

The reviewed 1.0.148 background bundle is not loaded by Chromium's extension
system. `electron/ai-trader-engine.js` starts it in a dedicated Electron
`utilityProcess` through `electron/ai-trader-engine-process.js`. Startup
checks the pinned manifest version and bundle anchor, injects
`electron/ai-trader-worker-bridge.js` into that exact bundle closure, and then
evaluates it once with Node's default dynamic-import loader so any lazily loaded
reviewed signing/exchange modules still resolve inside the utility VM. The
bridge exposes a fixed dispatcher for exactly the 49
reviewed `Bd` message handlers; it does not reimplement or selectively remove
their trading behavior. Login/logout, exchange sockets, wallet state, job
queues, `START_SCRIPT`, global scheduling, Ask AI/token selection, chart-history
analysis, close/cancel/TP-SL actions, order construction, and the upstream
confidence/leverage/minimum-notional/position/order/recheck/partial-close rules
all continue through the version-pinned code.

The utility process supplies only the host facilities that previously came from
Chrome: storage delegates to the same Electron-owned file, alarms use bounded
Node timers, notifications use Electron notifications, and tab/chart capture
delegates to the pinned TradingView MCP. The two reviewed screenshot-write call
sites delegate to the private Electron screenshot store, and cleanup remains
connected to the reviewed job/cache lifecycle. Recurring scheduler alarms update
the persisted next-run timestamp even when a previous round is still processing
and the overlapping cycle is skipped. The reviewed scheduler's
`getSavedTabs()` seam now returns opaque symbol mappings synthesized from the
saved selection/jobs, while its page-DOM health seam validates that mapping;
the real readiness/error boundary is the following TradingView MCP capture.
AI Trader is excluded from
`ensureExtensionsLoaded()` and generic extension management, so it requests no
browser-tab or tab-capture permission and produces no extension-load warnings.
Storage mutations are routed through the utility engine so the unchanged
`chrome.storage.onChanged` consumers still run. A saved installed login starts
the utility engine and dispatches the reviewed `RELOAD_WEBSOCKET` handler even
when the product window is closed.

`electron/ai-trader-page-bridge.js` keeps the original page layout and
controls. It adds the `LLM source` selector plus raw OHLCV/chart-input controls
near the visible TradingView URL settings in Trade Setting, remounts them after
reviewed React re-renders, and redirects only Chrome-specific chart
opening/capture, screenshot-history persistence, and installation assistance to
Electron. The generated native copy replaces the single Start-page
directory-permission guard plus its history read/delete calls with this fixed
bridge; the reviewed source artifact remains unchanged.
The original `Start Trading`, Ask AI, scheduler, place/close/cancel order, and
settings actions retain their labels and reviewed message dispatch. In API-key
mode the reviewed inference client remains active. In Cortex CLI mode only the
`$n.AI` inference adapter is replaced: trade decisions, quality checks, token
selection, chart ranking, and history analysis call the bounded
`/api/ai-trader/legacy-infer` route, while all downstream schedulers and
deterministic trading/risk rules stay in the reviewed bundle. Provider and model
readiness calls allow 90 seconds, longer than the Electron client's 75-second
probe budget, so a slow CLI probe cannot be cut off by the page bridge.

`electron/tradingview-mcp-client.js` uses the installer-pinned Dopamine
Trading MCP checkout. It calls `tv_health_check`, reuses coordinated Desktop
recovery, assigns available panes, and opens overflow symbols in additional
Desktop tabs. Capture selects each requested chart, consumes a bounded transient
screenshot, converts it to JPEG, deletes the MCP source image, and restores the
available pane view. It captures the complete chart page because the pinned
Desktop build can expose a tiny helper canvas as the first chart-region match.
Each capture waits for the selected chart to render, is serialized across
reviewed jobs, and uses a process/UUID-scoped transient filename so concurrent
requests cannot change the symbol, truncate, or delete one another's source
image. These transport substitutions do not start the Dopamine
trading supervisor and do not change the reviewed AI Trader decision or order
logic.

The retained `/ai-trader` React dashboard and Electron-native
`ai-trader-native-runtime.js` remain available for the authenticated Cortex
session/MCP prepare-confirm path and as a rollback-safe implementation surface;
they are not the App Store Open target. Electron main still owns the memory-only
prepared-plan registry used by the session MCP path. That separate path obtains
a fresh Hyperliquid snapshot, applies deterministic native plan checks, binds a
hashed one-use token, consumes it before submission, and performs readback
without blind retry.

Electron main also owns the memory-only prepared-plan registry. It refreshes
Hyperliquid state, applies deterministic exposure/leverage/geometry/conflict
checks, hashes one-use tokens, binds them to account/network/risk/mode, consumes
before submission, and performs readback without blind retry. The installed
product MCP remains a compatibility path for ordinary sessions, but its
prepare/execute tools delegate to this same native registry rather than owning
tokens or calling execution directly.

Launch-time inference and execution rollback gates are independently enforced
in Electron main. Hyperliquid mainnet is an additional fail-closed gate checked
at connect, prepare, and execute; testnet is the default rollout environment.

`lib/paths.ts` centralizes server-side locations. Electron duplicates a few
paths because the main process is CommonJS and starts before the Next server;
changes must keep both owners aligned. See `DATA_AND_STATE.md`.

Renderer-only appearance/layout state is a fifth owner: theme, dock sizes,
View-menu visibility, browser device/tool layout, and Usage filters live in
Chromium `localStorage`. It is restored at different times depending on
hydration requirements and is not part of `settings.json`.
Mobile Emulator visibility is the exception: its legacy key is reset during
hydration and the pane starts closed every launch, while explicit View/header
toggles still work for the current run.

The desktop pet is an Electron-owned exception to renderer layout state.
`app.getPath('userData')/cortex-pet-state.json` contains only its enabled flag,
size, pointer-following preference, snapped coordinates, and display ID. The
current animation/activity, session context, and metadata-only active-turn
display snapshot remain process-memory only. Next owns the active-turn registry;
Electron owns the polling cadence, validation, geometry, and presentation.

