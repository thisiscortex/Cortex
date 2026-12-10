# Verification status

Merged code baseline: `768008ca` on `codex/docs-v2-migration`, containing
`origin/main` at `9aae88b5` plus the documentation migration. The isolated build
below remains evidence from its explicitly recorded earlier source.

## Build evidence

The macOS arm64 isolated build passed on 2026-12-09 from a source snapshot that
excluded Git, dependency storage, prior build output and runtime/user state.
Verified stages:

- production Next compile and typecheck;
- Electron packaging and local ad-hoc signing, followed by strict signature
  verification;
- packaged launch and `/api/about` readback;
- arm64 Mach-O/native-module gate;
- bundle/runtime-load budget;
- packaged realtime voice;
- packaged Node PTY, Sharp, App Store Node 24.22.2 and npm 11.19.1.

Artifact:
`.cortex-run/isolated-builds/cortex-isolated-test-20261209T094343Z-arm64/Cortex Isolated Test.app`.
Its receipt records source `6505ebef7477b01ce8e9b4e3a89b34e33321b553`,
isolated state root `.cortex-ai-sessions-cortex-isolated-test` and
`notarized: false`. This is a local QA artifact, not a Developer ID/notarized
release and not published.

## Package verifier matrix

All 474 current `verify:*` package scripts have a recorded result after the
main merge, including explicit artifact-path reruns:

| Status | Count |
| --- | ---: |
| Passed | 384 |
| Failed | 84 |
| Timed out | 6 |

The complete per-script ledger and reasons are generated in
[`generated/latest-results.md`](generated/latest-results.md). A failure is not
silently converted to pass because a neighboring verifier succeeded.

## 2026-12-09 focused gates

Nine of the 12 verifiers introduced by the merged main range pass. The three
remaining failures are narrower than a generic feature failure:

- `verify:miniapp-native-storage:live` is rejected before build because its
  local Electron plan fixture omits the now-required `identityHash`.
- `verify:voice-input-ownership` and `verify:voice-unclipped-playback` both time
  out waiting for initial local WebRTC readiness; neither reaches its ownership
  or playback assertions.

Voice history navigation/session opening, ChatGPT Dots, web artifacts, session
apps, Mini App MCP, Builder Mini App Store, message reveal and turn-limit gates
pass.

## Additional resolved prerequisites

- Installed Homebrew Node 22 without relinking the user's default Node.
- Downloaded app-owner checkouts for Messenger Runtime, AI Trader, GitNexus and
  Caveman; OpenBot owner repo was not visible under the documented name.
- Built Telegram and WhatsApp darwin-arm64 release artifacts locally; app-owned
  source/release/browser cleanup verification passed. Nothing was uploaded,
  finalized or linked to a real account.
- Accountant, AI Trader, Caveman, App Store release-track, sidecar lifecycle and
  Telegram aggregate gates passed after their owner checkouts/artifacts existed.
- Live passes include Brain MCP, CUA embedded/native/Windows-E2E, external
  Codex, Mini App CLI one-shot/persistent, Builder source-clean, Cortex skills,
  realtime relay and messenger provider adapters.
- Post-merge dependency-lock parity, docs-v2 and Skool MCP focused gates pass at
  source `768008ca`.

## Important non-passing evidence

- Core Messenger runtime still routes WhatsApp to bundled Core source while the
  owner verifier installs both App Store runtimes.
- `verify:appstore-stage-runtime-deps` and `verify:main-merge-readiness` point at
  missing scripts.
- Packaged Macro HUD lacks `scripts/verify-macro-hud-smoke.mjs`.
- Transcript frozen fixture expects `workspaces/s05-a0`; current reader returns
  `s05-a0`.
- Shared transcript-renderer fixture currently times out waiting for its mounted
  harness; an earlier run reached sidebar setup and dereferenced a missing row.
- GitNexus package declares an App API version different from the Core verifier.
- The Mini App native-storage live fixture is stale against the local-artifact
  identity contract.
- Two local voice-browser probes never reach their feature assertions because
  WebRTC readiness times out.
- Several provider/product/platform/live gates remain failed or blocked; see
  [`fix-plan.md`](fix-plan.md).

## Evidence boundary

macOS source/isolated/package evidence does not qualify Windows physical UX,
Intel hardware, notarization, real messenger accounts, physical phone calls or
production publication. Those remain explicit blocked/unproven gates.
