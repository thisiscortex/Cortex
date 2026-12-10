## Fincept Terminal candidate

`thisiscortex/cortex-app-fincept-terminal` (private repository **1359665662**)
wraps Fincept 4.5.0 at `ec88590aa6e9c3ee76504a7571bcb1fcb2e1398e`. The
app-owned artifact installer verifies the official arm64 DMG and a rebuilt
Cortex executable; its native code remains AGPL-3.0-or-later with a required
corresponding-source release archive. The derivative is ad-hoc signed, with
no Developer ID/notarization or Windows/Linux build claim.

The manifest requires App API **1.5** and `llm:invoke`/`approvals:request`.
The existing AG-UI gateway forces native chat/agents to Cortex's selected
provider. Seven MCP entrypoints expose native status/catalog, durable submission,
job list/status/result and cancellation. The current catalog is 930 tools across
37 categories: 926 upstream tools, three Action Center queue operations and a
confirmed native tool enable/disable control.
Source-owned schemas, broker risk/account/entitlement checks and expiry apply.
One credential-export tool remains blocked; session reads and MCP results are
redacted. A catalog entry is not proof a broker operation succeeded.

ExplicitConfirm calls prepare normalized arguments and a fixed broker identity,
trading mode and Auto/Semi-Auto order mode, then request a native Cortex dialog.
Only its matching one-use verdict unlocks that operation; nested native calls
never inherit it. Semi-Auto orders may queue, then be inspected, approved or
rejected through Cortex. Legacy queued smart-order semantics remain refused.
Basket/split results and interrupted writes require broker reconciliation.

The controller journals receipts before dispatch and does not automatically
retry writes. Running-job Stop terminates the owned native process group and
Python children; status/discovery/cancel remain responsive and the next tool
relaunches native. This does not undo a submitted order. Uninstall removes the
managed wrapper/journal and retains upstream's `cortex` profile and shared
Python runtime. Detailed contracts and tests are in the app's
`docs/INTEGRATION.md`.

Local proof has exercised the actual native agent with the selected
`codex / gpt-5.6-terra / medium` provider, Node host approval, real native
Cancel/Approve once against a nonexistent layout fixture, and native/Python
process-group Stop/relaunch. No funded broker action or credential export was
performed. App/Core publication, Store GitHub App Contents-read access and the
maintainer's registry signature remain separate release prerequisites. The
unsigned Store preparation belongs in `~/Projects/thisiscortex`; no production
signing key is used by the app build.

Fincept's current candidate also pins and overlays the Python model factory:
team/member, workflow and saved-model overrides remain Cortex-managed, while
Fincept/Financial Datasets/Tavily keys remain available to native data tools.
Agent services are initialized on the Qt thread, and MCP listens to both
request-correlated normal and streaming completions. Accepted background jobs
survive chat/MCP teardown; use `fincept_cancel_job` or Settings → Stop current
job to stop native work.

The combined MCP catalog also includes connected external stdio servers with
complete input schemas, stable revision-checked pages and explicit server IDs
for colliding names. Native discovery has 930/930 registered handlers; one
credential-export tool remains intentionally blocked. External discovery follows
all cursor pages within declared limits and fails explicitly on malformed or
oversized catalogs. Calls preserve MCP content blocks/structured results and
bind confirmation to the exact client/config/schema. Native/host approval and
local LLM capabilities are removed from external child environments. Results up
to 16 MiB are retained, with chunked retrieval above 512 KiB. The app-owned
`verify:tool-coverage` fixture tests these routes without financial actions;
its approval handler is simulated and restricted to harmless fixture operations.

