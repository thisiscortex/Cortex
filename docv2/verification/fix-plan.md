# Verification failure plan

This plan is generated from actual attempted gates, not inferred TODOs. Full
script names and failure messages are in
[`generated/latest-results.md`](generated/latest-results.md).

## P0 — repository contract drift

1. **Missing verifiers:** restore or replace the stale
   `verify:appstore-stage-runtime-deps` and `verify:main-merge-readiness`
   package entries. Their referenced source files do not exist. Removing an
   entry is valid only when another named gate owns the same contract.
2. **Packaged Macro HUD:** copy `scripts/verify-macro-hud-smoke.mjs` into
   standalone or update the verifier/packaging contract if it is intentionally
   source-only; rerun isolated package verification.
3. **Messenger ownership:** reconcile `lib/messengers/runtime.ts` with App API
   1.15 ownership. The app-owned verifier installs both runtimes; Core still
   hardcodes WhatsApp to bundled source. Decide one authority, update code/docs,
   then rerun app-owned release and Core lifecycle suites.
4. **GitNexus App API:** reconcile the app manifest's required API version with
   Core's `verify:gitnexus-package` expectation before release-track claims.
5. **Transcript oracle:** review the project-label change (`workspaces/s05-a0`
   → `s05-a0`). If intended, update the frozen fixture and UI docs together;
   otherwise restore the reader behavior.
6. **Renderer fixture:** instrument the mounted-harness readiness timeout, then
   repair the sidebar-folder/composer row lookup exposed by the earlier run
   after Mini App project-bar changes. This one root breaks chat popup and
   transcript-renderer aggregates.

## P0 — provider context correctness

- Reapply current Kimi stable guidance on resumed turns.
- Give Muse a guide-only `cortex_context` profile or stop advertising its
  reader. Do not attach the unfiltered server: it also exposes memory mutation.
- Decide/document Kimi automation support.
- Extend system-prompt fixtures to Local, Meta API, Muse, Antigravity, Grok ACP
  and Kimi new/resume paths.

Detailed design: [`../providers/context-plan.md`](../providers/context-plan.md).

## P1 — contract assertions needing owner review

- App Store installed evidence, platform isolation, lifecycle Electron,
  dev-install uninstall state and registry managed-root cleanup.
- Builder App Store repository-empty expectation after latest Builder changes.
- Android Emulator MCP assertion and Intel install status mismatch (422 vs 400).
- Local Concierge automatic lifecycle, MCP and call-media assertions.
- Meta API/Muse engine assertions.
- OpenBot/Postiz/skill-catalog external package/catalog drift.
- Perspective identity/distinctiveness, product-platform, Pets and support
  bundle assertions.
- Session catalog Electron mount/freshness/relaunch, handoff, runtime approval,
  turn gate and post-mutation reconciliation assertions.
- Subagent Settings/About surface expectation.

For each: inspect the exact producer and consumer, decide whether code or
fixture is stale, update both docs and verifier, then rerun the owning aggregate.

## P1 — runtime/timeout diagnosis

- Add the required `identityHash` to the native-storage live fixture using the
  same identity producer as the real install plan, then rerun the full cold
  launch → write → relaunch → hosted readback flow.
- Instrument the first WebRTC readiness wait in voice input ownership and
  unclipped playback. Record peer connection, ICE, data-channel and input-track
  state so a setup failure cannot be mistaken for an ownership/playback bug.
- Protect Electron main's development stdout/stderr before the observability
  console boundary. Reproduce with closed inherited pipes and prove unrelated
  exceptions still reach the fatal observer; see
  [`incidents/electron-dev-epipe.md`](incidents/electron-dev-epipe.md).
- App approval, interaction-performance and fork-recovery soak exceeded the
  matrix timeout; rerun individually with phase logging and process cleanup.
- Antigravity menu, Claude auth UI, composer quota, Git last-turn and self-debug
  UI fixtures timed out waiting for expected DOM/state.
- Session UX found the app but not the composer textarea.
- Existing Cortex Development instance owns the single-instance lock, blocking
  Electron dev smoke; rerun after the owner closes it.
- Browser/error-fix/web-popup E2E gates require their expected local server.

## P2 — external/platform gates

- OpenBot owner checkout is not visible at the documented repository name.
- Grok secondary fork lacks login; Meta/live Perspective/OpenBot/Jarvis gates
  need their explicit account/model prerequisites.
- Windows installer/native/local-release require PowerShell/physical Windows;
  macOS fixtures cannot qualify them.
- Intel release requires physical Intel evidence.
- Notarization and publication were intentionally not performed.
- Real messenger account, physical call and financial execution remain outside
  fixture authorization and need explicit targets/data limits.

## Completion rule

A row moves to passed only from its own successful rerun or a documented alias
executed against the exact isolated artifact. Neighboring tests, source review
or a plan never count as runtime proof.
