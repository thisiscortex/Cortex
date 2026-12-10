## Windows regression verifier follow-up — 2026-12-04

On the same `main` SHA and Windows/Node/Bun toolchain, the complete mounted
transcript renderer passed (66.1 seconds). A normal-entry Cortex QA session was
first opened through Computer Use: Shift+Tab from quota focused Context and
visibly revealed the token tooltip. The QA app was then closed. Hidden mounted
tests now use offscreen rendering plus browser focus emulation before starting
the fixture, with a visible/focused precondition. This exercises actual CSS and
attention-aware polling without altering product attention policy. The context
assertion uses the browser's number formatting. Approval retains its 1500 ms
deadline; parked quota waits retain their badge/Stop owner while responding is
false, then transition through retry and completion at the existing cadence.
The runner awaits exit before retrying temporary-directory removal on Windows.

Additional stale fixtures discovered by the complete run were corrected:
sidebar absence checks tolerate a removed folder and restore a retired source
row before the independent pin-reorder case; fork history uses the authoritative
backward-page envelope/cursor; popup controls read `/api/status` and cover both
available and unavailable CapForge. Relay and browser setup assertions follow
the current silence/host-progress and product-only desktop contracts. Updater
assertions check backup-before-copy and failure rollback rather than destructive
replacement. The separate Windows installer rollback verifier passed.

Product-platform and session-fork verifiers also passed: the signing assertion
follows configured entitlements and bundle-derived helper names, and fork
fixtures use one host-canonical cwd for snapshots and first-send capabilities.
No signing script, installer or application runtime was changed in this
follow-up. Earlier Mini App implementation changes remain intact. Physical
macOS execution was unavailable; source-level profile/signing checks are not
physical signing proof. The previous standalone production build/smokes apply
to the unchanged application code; this test-only follow-up did not rebuild it.

`verify:windows` passed its first 23 checks, including the repaired relay/voice,
updater and Builder release-driver checks, then stopped at AI Trader's missing
owner checkout (`CORTEX_AI_TRADER_SOURCE_ROOT/runtime/manifest.json`). That is
an environment blocker, not an aggregate PASS. All six checks after AI Trader
passed separately (CUA installer/service, CRM source/window, cinematic cleanup,
macro HUD). A checksum-verified portable jq was used only through the verifier
process PATH; no system installation or PATH change was made. No skip was added
for the absent AI Trader payload.

Final focused runtime polling, typecheck and touched JavaScript syntax checks
passed. No task-owned app/build process remained. Two failed diagnostic renderer
scratch directories (about 48 MiB total) remain outside source because automatic
command review rejected their deletion; subsequent verifier scratch cleanup
completed normally.

Logs, red/green results, scope comparison and the real tooltip screenshot are
under `%TEMP%/cortex-regression-fix-20261204-48e8ecf6/QA-REPORT.md`.

