# Claude trading activation and native AI Trader verification

Verified on `w3i-main`, macOS arm64, 2026-10-05. No branch change, commit, push,
exchange connection, trading-service start or order submission was performed.

## Findings and changes

- The installed Claude Dopamine plugin was version 0.1.0. Its cached launcher
  spawned `tradingview-ensure.js` during every MCP startup despite the previous
  source fix in 90fa9c30. W3I's Install/Repair flow replaced provider caches with
  bundled version 0.1.2.
- Claude now checks the current visible user prompt for `dopamine-trading`,
  `dopamine-hyperliquid`, or `AI Trader`. Generic chart/coin/trading topics and
  hidden runtime/browser context do not qualify. Unrelated turns disable the
  owned Dopamine plugin through a single CLI-scoped settings override and omit
  the native AI Trader MCP; approval hooks and settings on disk are preserved.
  Explicit turns pass W3I's active managed runtime root to the plugin.
- Both bundled skill descriptions require a named request. Claude's skill
  frontmatter also disables automatic model invocation. The other providers'
  native AI Trader MCP attachment policy is unchanged.
- A separate native UI defect was reproduced during installation testing:
  key/secret relabeling selected their shared ancestor's first label, so each
  pass overwrote Exchange and retriggered MutationObserver indefinitely. An
  isolated renderer exceeded 100% of one CPU core and did not answer evaluation.
  Using the input's actual associated label fixes the loop. The native Login
  page was subsequently observed in the running W3I dev app.

## Verification

- `bun run verify:trading-skill-activation`: 18 real-runner turns cover fresh and
  resumed sessions, Default/Plan/Full, explicit activation followed by an
  unrelated turn, hidden context, MCP omission and active runtime-root routing.
- Real Claude CLI plugin listing with the turn override reported `enabled: false`
  even when a disposable project set `projectEnabled: true`. A listing without
  the override still reported the user plugin enabled, version 0.1.2.
- `bun run verify:dopamine-appstore`: passed, including seven launcher/recovery
  tests. The actually installed Claude plugin also completed three MCP
  initialize/list-tools/health cycles (84 tools). Disconnected health returned
  its expected error, and no TradingView recovery record was created.
- W3I App Store installed AI Trader package 0.1.0, runtime 1.0.148. The native
  install receipt and installed package were read back; package hashes verified.
  A real Electron utility-process smoke test reached ready and read empty
  isolated storage.
- `bun run verify:ai-trader` against the installed reviewed payload: passed.
- `bun run verify:ai-trader-native-login`: passed with the actual native preload,
  isolated IPC/storage and reviewed renderer. No test-only observer cutoff is
  used. Login renders with Exchange and both Hyperliquid labels intact.
- `bun run verify:system-prompts`, `bunx tsc --noEmit`, full `bun run build`, Node
  syntax checks and `git diff --check`: passed. Typecheck was rerun after build
  finished to avoid racing Next's generated type files.

The existing installed Cortex 1.0.158 remained running. Its Claude login page
had successful network responses but a stuck docked preview; opening the same
page in a separate native browser window displayed the login form immediately.
Claude CLI was logged out during that initial check; authenticated live retesting
is recorded below. W3I dev on port 4100 served the edited source;
these source changes have not been published in a packaged release.

## Authenticated live retest

After the user completed Claude login, the actual CLI reported `loggedIn: true`
with `authMethod: claude.ai`. Six real `claude-sonnet-5-5` turns completed through
the W3I dev session routes on port 4100 in an isolated test workspace:

| Case | Result |
| --- | --- |
| Ordinary greeting, new chat | Reply completed; Dopamine disabled; native AI Trader MCP absent |
| Ordinary JavaScript question, resumed chat | Reply completed; both capabilities remained off |
| TradingView concept question without a skill name | Reply completed; both capabilities remained off |
| Skill name mentioned, with tools explicitly prohibited | Native AI Trader MCP attached and plugin not disabled; no tools or launch. A plain name does not invoke a Claude user-only skill |
| Unrelated JavaScript question after that named turn | Reply completed; plugin disabled again and native AI Trader MCP absent |
| `/dopamine-hyperliquid:dopamine-trading`, acknowledgement only | Native slash invocation succeeded; no tools or application launch |

The first five cases were monitored every 250 ms for TradingView Desktop and
`tradingview-ensure.js` processes. No matching process was observed, and neither
the recovery decision file nor lock appeared. Thirty-five subsequent native
browser-state samples succeeded and contained no TradingView URL, including
during the slash-command check. Raw synthetic-turn NDJSON and summarized
results were retained under `/private/tmp/w3i-trading-check/live-retest/`.

TradingView Desktop is not installed in `/Applications` or the user's
`Applications` directory on this machine. The live proof therefore covers
provider activation/omission, absence of launch/recovery requests and browser
tabs, rather than opening and closing an installed Desktop application. No
exchange was connected and no financial action or chart-control tool was called.

## Extension to every local engine

The current-message gate now lives in `aiTraderMcpSpawnSpec(prompt)` and is used
by Claude, Codex, Meta's Codex harness, Local, Antigravity, Grok and Kimi. Codex
harness adapters include the owned-plugin disable in their existing per-spawn
config and route named requests to the active product's managed runtime.
A real `plugin/list` RPC returned the Dopamine plugin with `enabled: false`.
The CLI's ordinary installation listing did not reflect the runtime override;
that listing alone was not used as proof. Codex's override key must contain the
raw plugin id, without TOML quotes in the dotted segment.

A legacy-config regression exposed Antigravity retaining an old app-owned
`ai_trader` entry after the new capability was omitted. The adapter now removes
that entry before writing turn config and restores the prior bytes afterwards.
Plain Antigravity/Grok turns also join their configuration queues so they do
not bypass temporary removal. Grok's queue is shared across Next route bundles.
This queue guarantee is scoped to a host process, not independent CLI programs
or separate installed-app processes.

Verification after the extension:

- Seven-adapter matrix: 144 calls, new/resume, Default/Plan/Full, hidden context,
  named activation followed by ordinary chat, legacy config removal, and exact
  byte restoration. Auth and transports are fixtures, not seven paid-model runs.
- Prior Claude live evidence remains valid; Codex and Antigravity additionally
  completed four real model turns (new/resume for each) through W3I on port 4100.
  They called no tools; no TradingView/recovery process was observed and the
  recovery file/lock did not appear. Records are in
  `/private/tmp/w3i-trading-check/engines/live/`.
- Readiness: Claude/Codex/Antigravity were logged in. Grok was not logged in;
  Kimi required paid-plan access; Local was not configured. The Meta status API
  refused an untrusted test caller, so Meta real-model access was not claimed.
  Meta API/Muse provider verifiers nevertheless passed with their isolated
  fixtures, including credentials, host pooling and transcript projection.
- `verify:system-prompts`, `verify:codex-app-server-lifecycle`,
  `verify:antigravity-user-mcps` (direct script), `verify:ai-trader`, typecheck,
  full build and diff checks passed. TradingView Desktop is still not installed
  on this machine; the live claim is absence of launch/recovery activity, not a
  physical installed-Desktop visibility test.

Source stays on `w3i-main`. No commit, push, release, exchange connection or
trading-service start was performed for this extension.

## Verification with installed TradingView Desktop

At the user's explicit request, TradingView Desktop 3.4.1 was downloaded from
the official TradingView Desktop macOS URL and installed in
`/Applications/TradingView.app`. Its deep/strict code-sign verification passed;
Gatekeeper accepted Notarized Developer ID, TradingView, Inc., team 5ATN337F8Z.
No quarantine/security bypass was used. The installed Dopamine/TradingView MCP
still uses pinned revision 55534aab8c11f24655b7d8d4de82e6bece14c8b4 and exposes
84 tools.

With Desktop installed and closed, the Claude and Codex cached launchers each
completed three initialize/list/health cycles without launching the app or
writing recovery state. Six actual Claude/Codex/Antigravity new/resumed chat
turns also left Desktop closed, with zero sampled Desktop/recovery processes.

An explicit Claude skill request then ran the managed ensure helper once and
launched the actual Desktop app with CDP at 9222. The recovery record reported
`decision: launch`, `connected: true`, no retry and no error. The listener was
owned by the `/Applications/TradingView.app/Contents/MacOS/TradingView` process,
not an external browser. Direct installed MCP reads returned BATS:AAPL, D,
chart type 1 and Volume.

The first Claude plugin connection failed while the separate direct MCP client
worked. The stdio SDK only inherits a small default environment; the Claude
plugin config now explicitly forwards the active-product runtime-root variable.
Bundled Dopamine version 0.1.3 was installed through W3I Repair and both provider
caches were refreshed. A fresh real Claude skill turn then successfully called
`mcp__plugin_dopamine-hyperliquid_tradingview__tv_health_check` and
`mcp__plugin_dopamine-hyperliquid_tradingview__chart_get_state`, reading the same
BATS:AAPL/D chart from Desktop. The plugin-config forwarding regression and the
launcher/recovery suite passed.

After the QA-launched Desktop process was stopped, its process and 9222 listener
were absent. An ordinary resumed Claude turn in that exact skill conversation
completed with no tools, no Desktop/recovery process and unchanged recovery
state: prior skill use did not reopen Desktop. No TradingView account was
connected, no trade was submitted, and no trading service was started.
Records are under `/private/tmp/w3i-trading-check/desktop/`. This physical
Desktop test supersedes the earlier not-installed limitation for the tested
live engines and MCP connections; unavailable Grok/Kimi/Meta/Local real-model
access remains unclaimed.
