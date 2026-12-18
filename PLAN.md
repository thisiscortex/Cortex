# PLAN: Skydive-like realtime voice computer-use in Cortex

## Shipped so far (all green, 96 tests)

- Steps 1-2: change-gated screenshots (`screenshot-gate.mjs`) wired into both
  MCP backends, proven live by `scripts/computer-mcp/timing-probe.mjs`.
  `lib/computer-use-session.ts` (session cache, AX differ, bounded diff
  render) is written and unit-tested but NOT yet wired: nothing outside its
  test imports it, and `cua-bridge.mjs` still returns the full AX capture.
- Step 3: `computerInstructionForTurn` with Vietnamese computer verbs in
  `lib/voice/realtime-executor-context.ts`.
- Step 4: `scripts/computer-mcp/loop-rules.mjs` appended to the screenshot
  tool description.
- Step 5: per-tool deadlines (`tool-deadline.mjs`) wired into both servers.
- Step 8: takeover guard states plus hash-chained audit in both servers.
- Step 9: `frame.mjs` binary codec (raw payloads, capability HELLO,
  forward-compatible reads) plus `frame-transport.mjs` (unix-socket
  server + one-shot client, HELLO round-trip and split-chunk delivery
  proven by real loopback tests) plus `screen-stream.mjs` (Skydive's
  actual main protocol as evidenced: no video-codec stream in its
  driver/docs/service binary — rapid state+screenshot polling, 330
  waits + 110 js calls per session, diff-first everything; the stream
  publishes full frames on change and ~60-byte markers otherwise) plus
  `screen-stream-cache.mjs` + `screen-stream-run.mjs`: one publisher per
  machine keeps the latest frame warm; the screenshot tool serves it in
  ~60 ms instead of ~350 ms (measured live: 334 → 62 ms), falling back
  to direct capture whenever the stream is stale or missing.
- Step 7 runtime: `screen-memory-scheduler.mjs` (pure capture decision:
  initial / focus-change / screen-change / idle-heartbeat / min-gap /
  quiet), `lib/screen-memory-daemon.ts` (tick loop over an injected
  probe, never throws on probe errors) and `lib/screen-memory-probe.ts`
  (real macOS `screencapture` + best-effort nut-js focus), verified live:
  two ticks wrote two searchable rows to sqlite.
- Step 10 learn-compile: `recording-patch.mjs` (pure out-of-range-safe
  step patch with edited provenance) wired as `patch_recording_step` in
  the nut server (schema, mutating/recorded sets, handler) so a failed
  replay step is fixed in place instead of re-recorded.
- Step 7 text: `lib/screen-memory-ocr.ts` (system tesseract, no new npm
  dep, '' on any failure; only `eng` traineddata exists so Vietnamese
  diacritics are lossy) wired into the probe behind `SCREEN_MEMORY_OCR=1`,
  verified live: 1588 chars off the real screen into sqlite.
- Step 10: structured replay-failure payloads wired into replay errors.
- Step 11: `durationMs` timing clocks on mutating audit lines.
- Step 7: `lib/screen-memory-store.ts` (redacted text index, encrypted
  thumbnails, recall, retention). The daemon and probe are tested but
  NOTHING starts them yet (no caller of `createScreenMemoryDaemon` outside
  tests), so screen memory does not run in the app. Starting it must be
  explicit opt-in (it captures the screen continuously).
- Remaining open: wire session AX-diff into `cua-bridge.mjs` behind a flag,
  start the screen-memory daemon behind an opt-in, step 6 E2E timing proof,
  socket transport wiring
  for the frame codec, full learn/compile/run programs.

## Goal

Give Cortex a Skydive-class experience: hold to talk (Vietnamese included),
watch it act on the Mac within seconds, interrupt mid-action by voice. Built
on stacks Cortex already owns: the Jarvis voice pipeline (`lib/voice`,
`codex-realtime-client`) and the computer-control stack
(`lib/computer-control.ts`, `lib/cua-driver`, `engines/codex-app-server.ts`).
No Skydive embedding: Skydive is closed desktop software with no public API.

## Success Criteria

- A voice command in Vietnamese ("mở TextEdit", "gõ xin chào") acts on the
  Mac end to end with no API key beyond the existing Codex sign-in.
- First visible action lands in seconds on a warm session, not tens of
  seconds; repeat actions reuse session state instead of re-observing.
- Risky actions (send, delete, pay, credentials) still ask first; Esc-style
  stop and voice interrupt work mid-action.
- Rollout stays behind the existing `computerControl` session flag, so
  turning it off restores today's behavior exactly.

## Approach

Clone Skydive's architecture one to one on the client side; write every line
fresh. Reverse-engineering (ChatGPT.app `app.asar`, `@oai/sky` bundle,
`SkyComputerUseService` binary, live traffic capture) gives the full
blueprint: a persistent REPL-style session over a local socket server,
tool calls whose results carry fresh state, accessibility-tree diffs with
full refresh on demand, element-id actions with coordinates as fallback,
audio recorded in parallel inside the same turn, per-request deadlines with
pipelining, change-driven capture, and strict anti-polling loop rules. The
plan ports each mechanism in Skydive's shape instead of reshaping Cortex's
current turn-based architecture around them; existing Cortex pieces (CUA
driver install/provision/doctor, MCP handoff, vision/som/ax modes) become
the native backends behind the cloned interfaces.

Clean-room rule: port ideas and protocol shapes only, never Skydive code.
No decompiled or minified source enters the repo, not even adapted. Every
line is written fresh against Cortex conventions.

What is not cloned because it lives on OpenAI's side: the realtime
computer-use model itself, the broker/guardian server components, and the
hardware-tuned video pipeline. Substitutes: the Codex model via the existing
engine, the local heuristic gate (already extended), JPEG/region screenshots
with change gating first and codec streaming later.

Key decisions:

- Mirror Skydive's session and call shapes exactly (persistent session,
  batched action-plus-state calls, diff-first observations, parallel audio
  in-turn) instead of adapting Cortex's per-turn request/response flow.
  Reason: the speed lives in the shape, not just the parts.
- Reuse only the native backends that already exist (CUA driver, MCP
  handoff, ax/vision modes) behind the cloned interfaces; everything
  session-shaped is new code. Reason: drivers are interchangeable, the
  session architecture is the moat.
- Vietnamese support is a requirement, not a stretch goal: STT language
  handling plus imperative/risk/stop-word coverage in the local decider and
  gate, verified with the BlackHole loopback self-test proven this session.
- Defer video-codec streaming (hardware H.264 fMP4 segments). Reason: the
  measured win comes from fewer round trips and diffs, which region
  screenshots plus change-gated capture already deliver; codec parity is high
  cost for marginal gain.
- Roll out behind the existing `computerControl` session-settings flag
  (default false). Rollback is flipping the flag.

## Steps

1. Persistent session server in Skydive's shape.
   New session layer mirroring the sky service: REPL-style state kept across
   turns, tool results that carry fresh state, batched action-plus-state
   calls. Native execution delegates to the existing CUA driver and MCP
   handoff as backends; the session protocol itself is new code.
2. Diff-first observations with element-id actions.
   Accessibility-tree diffs by default with full-tree refresh on demand,
   region screenshots, element-id first with coordinates as fallback (ax
   mode). Result shapes extend `COMPUTER_USE_ACTIONS` and
   `computer-use-presentation`; nothing copied from the reversed bundle.
3. Voice fused into the same session.
   Extend the `computerControl` path in `realtime-executor-context` and the
   chat-hud realtime instructions so mic audio streams while actions run and
   voice interrupt cancels the in-flight turn. Reuse `JarvisVoiceStage` UI
   unchanged. Add Vietnamese coverage (STT language, imperative/risk/stop
   words) mirroring the local word-list pattern.
4. Skydive's loop rules as system-prompt policy.
   Port the documented rules: batch deterministic actions with one state
   read, never re-poll state without an intervening action, stop when the
   result is visible. No code beyond prompt text.
5. Local transport hardening.
   Unix-socket IPC with per-request deadlines for the CUA hop (mirroring the
   sky native pipe) and change-gated capture instead of polling. Measure
   before/after per-action overhead.
6. E2E proof.
   BlackHole loopback self-test (TTS Vietnamese clip into virtual mic,
   assert actions) plus a timing table: speech-end to first action and per
   action, before vs after. Keep the FEATURES.md desktop-automation docs and
   the computer-control self-test green and extended.
7. Screen memory (vitalops/opendesk, MIT).
   Background daemon recording on app/window change plus idle fallback;
   AX text first with local OCR fallback; secret redaction before storage;
   encrypted thumbnails plus text in local SQLite. Two tools: read-only
   recall (`search`, `show`, `timeline`, `status`) and management (`pause`,
   `resume`, `deny`, `config`, `delete`, `export`), so an agent can be
   granted recall without the power to silence or erase capture.
   Acceptance: "what was on my screen at 3pm" and "pause for an hour" work
   with machine offline; nothing leaves the machine.
8. Takeover plus hash-chained audit (vitalops/opendesk, MIT).
   One guard state file (`running`/`stopped`/`takeover`) re-read on every
   tool call; stop/resume/takeover/handback commands with instant effect;
   the agent receives an actionable REFUSED error, never a silent failure.
   Every tool call appends to a hash-chained JSONL audit log.
   Acceptance: takeover mid-run visibly pauses the agent with the reason;
   tampering with a log line breaks the chain check.
9. Binary framing for local transport (vitalops/opendesk protocol docs, MIT).
   msgpack frames with version and type, raw bytes never base64, capability
   manifest in the HELLO handshake, forward-compatible reads ignoring
   unknown fields. Applies to the step 5 socket work.
   Acceptance: a frame carrying a screenshot pixmap is smaller than its
   base64 JSON form; an old client skips unknown fields without error.
10. Learn and deterministic replay (vitalops/opendesk, MIT).
    Record mouse/keyboard/screenshots into trajectories; compile to
    editable step programs; run without the model with postcondition
    checks; on failure return failed step, reason, screenshot, and
    remaining steps for self-heal; support single-step patch. Extends the
    existing record/replay action macros rather than replacing them.
    Acceptance: a recorded form-fill replays green with no model call; a
    deliberately broken step returns the self-heal payload.
11. Freefall-grade execution details (Freefall, MIT).
    Execute planner lines the moment each line completes instead of waiting
    for the turn; instant no-model fast path for fixed commands (scroll,
    tabs, zoom, chords) through the same safety gate; per-action timing
    clocks (observation, transport, inference, dispatch, app response,
    feedback) logged locally with replay/bench commands; loopback-only
    local STT that refuses redirects, proxies, and keys; untrusted
    working-directory configs that cannot reroute providers or weaken
    safety; signed update manifests.
    Acceptance: fixed commands complete in milliseconds with no model call;
    the timing table attributes every millisecond of a slow action.

## Validation Plan

- Steps 1-2: repo unit/verify scripts for the touched areas
  (`scripts/verify-*.ts` family, CUA driver doctor) plus a session-persistence
  probe: two turns share one session id and the second turn sends no full
  tree.
- Step 3: BlackHole loopback test with a Vietnamese clip, asserting the exact
  typed text and the opened app; manual hold-to-talk pass in the Electron app.
- Step 4: prompt-level check, no automation needed.
- Step 5: per-action overhead table from the E2E harness, before vs after.
- Step 6: full timing table and a fresh-eyes manual run (open app, type text,
  interrupt mid-action by voice). Flag-off run must behave exactly as today.
- Steps 7-8: daemon tests (change-trigger plus idle fallback, redaction
  unit tests with secret fixtures, recall queries against a seeded store);
  takeover drill mid-run asserting the REFUSED reason; chain-break detection
  test on a tampered audit line.
- Steps 9-11: framing round-trip tests including unknown-field tolerance;
  recorded-program replay green without model plus self-heal payload test;
  instant-command latency check and a timing-table completeness check.
  Attribute MIT sources (vitalops/opendesk, Freefall) in code comments.
  treeot OpenDesk is AGPL: ideas only, no code enters the repo.

## Risks / Open Questions

- Risk: Codex computer-use allowance/quota burn while listening. Mitigate by
  keeping the session idle-cheap (no polling; capture only on change) and
  documenting usage in-app.
- Risk: macOS permissions (Screen Recording, Accessibility, Input Monitoring,
  Microphone) per terminal/app. Mitigate with the existing doctor flow and
  plain-word fixes.
- Risk: upstream Codex changes the `computer_use` surface. Mitigate with the
  CUA driver runtime-manifest check already in the repo.
- Open: none blocking. Model choice for the planner stays whatever the
  session already uses.
