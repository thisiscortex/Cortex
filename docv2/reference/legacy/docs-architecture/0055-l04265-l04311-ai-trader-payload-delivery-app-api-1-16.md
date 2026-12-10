### AI Trader payload delivery (App API 1.16)

The reviewed 1.0.148 HTML/JavaScript/media payload is owned by
`thisiscortex/cortex-app-ai-trader`, not packaged in Core. Its manifest is a
`package-only` compatibility addon for the existing native AI Trader app card.
The native window/utility process, 49-handler bridge, TradingView, inference and
financial approvals stay in Core. `electron/ai-trader-package.js` resolves the
installed `appstore/ai-trader/current/runtime/` tree and verifies its bounded
hash inventory before execution. There is no bundled/development/legacy-copy
runtime fallback. The adapter validates unchanged payload bytes before the
engine commits installation; failed replacement uses engine rollback.

On Windows, the Core page bridge uses `input.labels` (or an enclosing label) when relabeling
exchange fields. Searching a shared form ancestor could select the same label
for two inputs and create an unbounded MutationObserver loop. The Chromium
bridge verifier checks distinct labels and that the renderer timer can run.
macOS retains the original container-based lookup. The platform-isolation
Chromium fixture compares that behavior with the frozen pre-fix source.

Existing native install disclosures remain authoritative. Native lifecycle
calls the UI-token/loopback-only `/api/ai-trader/package` endpoint; public
generic installer routes reject this id. Update/repair retain data, require
active trading to be stopped, fence native UI/MCP mutations, close the native
window/socket and await actual utility-process exit before changing files.
Ordinary window close retains the existing background-job behavior. Uninstall
still requires native confirmation and erases native account/settings/history
state. The payload-only route removes package files, never native userData.
Legacy native markers without a package produce Install/Repair guidance while
retaining their data. Core paths are wired from the active Cortex data root,
not Electron userData; the two state owners remain distinct.

The native browser retains Electron's original user-agent, including the
runtime/app product tokens, for the browser partition and federated popups.
`electron/internal-browser-main.js` does not rewrite the application's
user-agent fallback. Stripping the tokens into a stock-Chrome-shaped identity
can itself trigger Google's insecure-browser rejection after the identifier
step. Existing provider-specific compatibility overrides, such as Discord's
web-bundle selection, remain scoped to their owning provider.

Federated authentication popups are manual account surfaces: native window
creation explicitly disables inherited browser preload and matches the docked
opener's sandbox state, because Electron 45 severs `window.opener` on a mismatch.
The controller skips automatic browser-injection wiring and CDP diagnostics
for these popups, while retaining their existing partition/opener relationship
and lifecycle observation. This is an authentication-surface isolation measure,
not proof that Google accepts embedded authentication.

