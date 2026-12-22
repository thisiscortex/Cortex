# Realtime voice

Realtime voice uses speech-to-speech plus a durable local-provider executor for
actions. The speech layer receives a compact capability brief; actionable work
crosses the host relay and the executor resolves live tools/context. Browser
intent can pre-open a target but cannot decide authority or completion.

Owners: `lib/voice/codex-realtime-*`, `app/api/voice/realtime/`,
`lib/engines/codex-app-server.ts`, executor/context/relay modules.

Provider browser surfaces are disabled for routed executor work. Session leases,
Stop and process-tree termination remain fail-closed. Subagent rollout
continuation has a separate bounded context path.

Current calls retain complete playback state and can persist bounded text-only
voice history. Startup memory and recovery reopen the exact provider/session;
playback-ready receipts prevent clipped audio from counting as completion. See
[`voice-history.md`](voice-history.md).

The isolated packaged realtime-voice gate passes. Two new local browser probes
for input ownership and unclipped playback currently time out at initial WebRTC
readiness before their feature assertions. Until those probes reach their
assertions and a real microphone run passes, complete capture/playback ownership
remains unproven.

Dive voice computer-use turns take the fast executor lane with a reduced skill
context and warm the shared screen publisher at call start so the first
capture serves a warm frame; prompts prefer batched computer actions with a
single trailing capture over capturing between every step.

Verify: `bun run verify:codex-realtime-voice`, media/browser/context/executor
verifiers, typecheck and the manual matrix in the realtime plan.

## Computer Use during a call

A fresh draft records its opt-in after driver provisioning. Existing chats use
the saved provider, home and session setting. Dive requires Screen Recording
and Accessibility only on macOS; Windows skips those unavailable grant probes
but still requires an eligible plan and a verified CUA driver. Its preflight
uses the shared live Codex quota loader, so a slow app-server read can fall back
to the authenticated usage endpoint instead of leaving Dive disabled. When the
driver is missing, the first Dive click shows a busy state, waits for the shared
installer to reach a verified terminal success, refreshes preflight, and continues
the same click into voice; failures and timeouts leave the driver hint visible.
A conflicting
request to start with Computer enabled returns HTTP 409
(`computer_control_off`). The legacy Dive button waits for confirmation before
starting. The speech connection itself has no desktop tools.

Jarvis checks the settings owner at transcript arrival, executor handoff and
before dispatch. Ownership moves from the draft to the canonical chat with
continuity. Enabling applies on the next handoff. Disabling uses the session
Stop path immediately. Only HUD and Dive request the CUA mutation path.
Business calls never inherit this opt-in. For diagnostics compare the saved
setting, the executor flag and the `turn.tools` MCP inventory before diagnosing
an OS permission error.

## Dive launches the real Skydive (macOS and Windows)

When OpenAI's Skydive is installed (`~/.codex/skydive/Skydive.app` or the copy
inside ChatGPT.app on macOS; the `OpenAI.Codex` packaged Skydive app on Windows),
the composer Dive button no longer starts Cortex's own realtime voice call.
`electron/skydive-main.js`
launches it like Jarvis voice: trusted-renderer IPC (`skydive:status|launch|stop`,
event `skydive:state`) exposed as `claudeSessions.skydive`.

- Skydive already running (hosted by ChatGPT): re-opened with
  `open -b com.openai.sky.dive`; never double-spawned. State/stop are unknown
  because the settings channel belongs to ChatGPT.
- Not running: Cortex hosts it. A unix socket in a private temp dir plus a
  random token; env `SKYDIVE_SETTINGS_SOCKET`, `SKYDIVE_SETTINGS_TOKEN`,
  `SKYDIVE_HELPER=0`, `SKYDIVE_BACKGROUND_LAUNCH`. The first line from Skydive
  must be the token; then newline-delimited JSON launcher state
  (`working` / `visible` / `returning` / `closed`); `{stop:true}` stops a task.
- Voice, screen capture and the computer-use model live in Skydive/OpenAI.
- Windows checks the registered `OpenAI.Codex_2p2nqsd0c76g0!Skydive` Start
  app, then opens the host's `codex://skydive` activation route. The host reveals
  the companion directly, including an existing background instance. Launching
  the Start app or taskbar executable alone can instead show shortcut setup.
  Dive does not synthesize a shortcut or route an installed Skydive into Jarvis;
  OpenAI's own account, onboarding and OS permission checks still apply.
  This route opens the text composer; it does not start voice. Automatic voice
  start is not qualified on Windows: the current Skydive runs at High/UIAccess,
  and the pinned CUA daemon cannot obtain its actionable microphone tree from
  a normal-integrity host. A signed UIAccess worker being present is not proof
  that its parent-daemon forwarding path is available. Do not report voice ready
  from a successful URI launch or an unconfirmed click.
- The Windows embedded CUA host uses the selected product's app ID, including
  development runs. The SDK rejects display names containing spaces as an
  invalid host identifier. The macOS bundle-ID lookup is unchanged.
- Not installed or unsupported platforms: falls back to the previous Dive flow.
- Owned-host mode is verified against a protocol stand-in only
  (`electron/skydive-main.test.js`), not against the real app.
