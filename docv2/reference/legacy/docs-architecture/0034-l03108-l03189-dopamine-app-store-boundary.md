### Dopamine App Store boundary

The Dopamine Trading source is owned by Cortex under `addons/dopamine-trading`.
That self-contained directory includes the engine/service, monitor source,
`hl_bot` and validated TradingView Pine strategies, backtests, tests, focused
references, and Cortex-facing Codex/Claude
marketplaces, plugins, and skills. `electron/copy-assets.mjs` places the same
directory beside the packaged standalone server. Its install path is Store card
-> `/api/appstore/install` -> `lib/dopamine-installer.ts` -> staged bundled-source
copy and locked dependency verification -> pinned TradingView MCP checkout and
source-maintained usable-chart-target patch -> dependency install -> MCP
initialize/list-tools/health-call smoke test, including
the pane and shell-tab tools required by AI Trader -> managed
runtime activation -> provider CLI marketplace installation from the activated
add-on -> App Store state reconciliation.
Repair stops an explicitly running old monitor and supervised trading worker
before replacing the runtime, restarts the worker only when its prior desired
state was running, and restores the previous copy if activation fails. Provider registration results
are recorded independently so a missing provider CLI does not discard the
installed trading project.

Install is setup-only. It does not start `scripts/service.js`, start the monitor,
enable a strategy loop, or enable live execution. The provider plugins expose
TradingView MCP as their only MCP server and launch the pinned checkout from the
managed runtime. Both launchers are passive: initialization, discovery and health
checks start only the MCP server. A current visible named trading request opts
into the plugin; explicit live chart work may invoke `scripts/tradingview-ensure.js`
once. Its existing cross-process lock coordinates CDP reuse, launch and bounded
restart, including first-run self-relaunch recovery.

`GET /api/settings` runs `lib/dopamine/plugin-safety.ts` synchronously before
returning settings. This offline migration atomically replaces only the launcher,
skill and MCP declaration in existing managed plugin roots and the exact
`dopamine-trading/dopamine-hyperliquid` provider cache. Claude registry entries
must resolve to an examined root. Each named activation repeats readback; a
missing/unsafe bundle, unverified registry, symlink, hardlink or failed write
disables that provider plugin for the turn and leaves migration pending. Marker
success is diagnostic, never permission to skip inspection. Runtime data, package
versions, provider registry, dependencies and running services are untouched.
All Codex app-server clients default to trading-disabled, covering auxiliary
model/goal/compaction/voice clients; only a verified named turn supplies an
enable override. Claude compaction also supplies a disable override.
The original trading project MCP/service code remains bundled as project source,
but App Store installation does not register or start it.

Configuration, service lifecycle, and monitor control use Store modal ->
`/api/appstore/dopamine-config` -> `lib/dopamine-config.ts` -> the managed
`scripts/service-manager.js`/`scripts/service-supervisor.js` or
`scripts/monitor.js`. The server accepts a public Hyperliquid account address
and, optionally, a separately approved API/agent-wallet private key. The public
address is stored in `data/config.json`; the input-only signing key is written to
the owner-only `data/execution.env` outside the replaceable runtime. GET,
readiness, logs, monitor commands, provider-plugin processes, and TradingView MCP
never receive or return the key. Only the explicitly started supervised trading
worker loads it, while `dryRun: true`, `execution.allowLive: false`, and the
independent live-execution environment gate remain unchanged.

The replaceable `current/` runtime owns code and dependencies; sibling `data/`
owns mutable `service.json`, `rules.json`, position state, desired/run PIDs, and
service logs whose status/log reads are tail-bounded. `service-manager.js` initializes those files from safe
bundled defaults, applies narrow coin/timeframe/direction/strategy-whitelist
changes, and starts or stops a detached `service-supervisor.js`. The supervisor
owns `scripts/service.js`, restarts it with bounded backoff after a crash, and
continues independently of Cortex and the LLM task. The agent/plugin is therefore
only a control plane: it may inspect status, change policy/TradingView strategy,
and explicitly restart or stop the service; it must not remain alive to watch
trades. Strategy authorization uses the incoming signal's `indicatorType` in
addition to pair, timeframe, and direction filters.

The monitor
binds to loopback and returns its token-bearing bootstrap URL only for an explicit
start/open action; that URL is passed to the existing internal-browser navigation
boundary and is never returned by ordinary status/readiness calls.
The TradingView readiness action asks the Dopamine config controller to start a
fixed, background command-line download from TradingView's official package
host into a collision-safe `~/Downloads` filename, then uses the native-browser
boundary to open TradingView's Desktop page. Completion launches the downloaded
installer through the platform command and leaves an explicit retry action in
readiness. The renderer never supplies a download URL or filesystem path.
Codex and Claude load the managed add-on's plugin definitions through their
native plugin systems. Cortex never injects trading instructions into prompts.

