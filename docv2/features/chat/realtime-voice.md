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
the saved provider, home and session setting. A conflicting request to start
with Computer enabled returns HTTP 409 (`computer_control_off`). The legacy
Dive button waits for confirmation before starting. The speech connection
itself has no desktop tools.

Jarvis checks the settings owner at transcript arrival, executor handoff and
before dispatch. Ownership moves from the draft to the canonical chat with
continuity. Enabling applies on the next handoff. Disabling uses the session
Stop path immediately. Only HUD and Dive request the CUA mutation path.
Business calls never inherit this opt-in. For diagnostics compare the saved
setting, the executor flag and the `turn.tools` MCP inventory before diagnosing
an OS permission error.

## Dive launches the real Skydive (macOS)

When OpenAI's Skydive is installed (`~/.codex/skydive/Skydive.app`, placed by
ChatGPT.app, or the copy inside ChatGPT.app), the composer Dive button no
longer starts Cortex's own realtime voice call. `electron/skydive-main.js`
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
- Not installed or non-macOS: falls back to the previous Dive flow.
- Owned-host mode is verified against a protocol stand-in only
  (`electron/skydive-main.test.js`), not against the real app.

The Computer opt-in may be toggled while a call is still starting: the start request reads the latest composer value, and a draft start also honors a toggle already saved on its draft row.

### Dive screen task transcript and monitoring

Each daemon-driven `run_screen_task` writes `<state>/logs/dive-transcripts/<start>-<taskId>.jsonl`
(prompt, commands, model messages, final `outcome`/`report`). It contains typed text:
owner-only files, newest 200 kept. The CLI fallback lane does not write one.

The screen model ends every task with a `TASK_DONE:` / `TASK_FAILED:` label; the session
closes on it. No label means `outcome: unconfirmed`, which must not be reported as success.
`lib/voice/dive-task-monitor.ts` tails the transcript during the executor turn and feeds
started / working / finished lines to Jarvis, without echoing typed text.

A second relay call for an utterance that is already answered (`same turn + spoken turn`, new
call id) runs nothing and returns `already_reported` without the summary, so it is not narrated
twice. A retry of the same call id still returns the original result.

### Handoff acknowledgement

Speech prompts end with `VOICE_HANDOFF_ACKNOWLEDGEMENT`: one short spoken sentence at
delegation, then silence until the result. It is the only exception to the silent-delegation
rules above it; a fully mute handoff produced audible garbled output from the server.

### Skyreverse binary

The client lives in `native/skyreverse`. Build and sign it with `native/skyreverse/tools/build-release.sh`,
then `bun run prepare:skyreverse` stages it for packaging.

### Direct screen task

The relay also offers `screen_task` (`lib/voice/direct-dive.ts`, on unless
`CORTEX_VOICE_DIRECT_DIVE=0`), which runs Skyreverse without a Codex executor turn. It runs only on
macOS, with Computer on, a permission mode that skips approvals, and Skyreverse as the session's
computer backend (entitled default or explicit choice). It stops with the voice stop controls.

The daemon keeps a session that reported its outcome open for five minutes. The same owner (chat
session) sends the next task into it with `input.text.append`; no screen frames are sent while it
waits. A stop, an unconfirmed end, another owner or another effort level starts a new session.

The `run_screen_task` tool card in chat shows the task's Skyreverse steps, read from its transcript
through `POST /api/computer-control/dive-steps`. Typed text appears there, clipped. The direct
`screen_task` path has no tool call, so it records a `screen_task` voice row (live event and voice
history) that carries the same step card. In a brand-new chat, or when the permission mode needs
approval cards, the host runs the same request as `execute_task` itself (which creates the session
that keeps the history). The request Dive receives is the
bound server transcript, not the speech model's copy; `done` with zero actions is reported as unconfirmed.
