# DeskDive (bundled computer-control backend)

DeskDive is an unmodified third-party binary (`deskdive mcp`, stdio JSON-RPC,
`MIT OR Apache-2.0`) that Cortex ships **inside the app** as an optional
computer-control backend. It is installed and updated with Cortex; nothing is
downloaded on use, and there is no install state, receipt or uninstall step.

Status: Phases 1-5 (pinned, bundled, hosted, MCP server, session setting,
Jarvis wiring, Chat HUD controls). CUA stays the default; a user picks DeskDive
per session in the Chat HUD's Computer panel. Only the Chat HUD has the control:
the main window and popup have no DeskDive UI. The working plan and Phase 0 measurements are in
`plans/deskdive-integration/` (local, gitignored).

Owners: `addons/deskdive/`, `scripts/prepare-deskdive.mjs`,
`scripts/deskdive-prepare-lib.mjs`, `electron/deskdive-{resolve,rpc,host,bridge}.js`,
`electron/deskdive-{ipc,doctor}.js`, `lib/computer-backend.ts`, `components/computer-backend/`,
`scripts/computer-mcp/deskdive-{server,tools,policy}.mjs`, `lib/computer-control.ts`
(`computerBackend`, `releaseDeskDiveSession`), `fixtures/deskdive/fake-deskdive.js`.

## Layout

- Pin: `addons/deskdive/runtime-descriptor.json` (version, upstream commit,
  per-target archive url/bytes/sha256, binary name/size, verification level)
  with `LICENSE-*`, `NOTICE`, `licenses/`, `UPSTREAM.md`.
- Build: `scripts/prepare-deskdive.mjs` + `scripts/deskdive-prepare-lib.mjs`
  stage `build-resources/deskdive/<mac-arm64|mac-x64|win-x64>/` (gitignored);
  `scripts/build-macos-architectures.mjs` runs it per arch;
  `electron-builder.config.cjs` ships it as `extraResources` -> `<resources>/deskdive`.
- Runtime lookup: `electron/deskdive-resolve.js` (`resolveDeskDive`).
- Host: `electron/deskdive-host.js` runs `deskdive mcp --headless` as a child of
  Electron main (so macOS TCC credits Cortex), `deskdive-rpc.js` is its stdio
  JSON-RPC client. Created in `electron/main.js`, disposed on quit.
- Routes (`electron/deskdive-bridge.js`, mounted by `electron/computer-control-main.js`
  under `/api/computer-control/deskdive/`): `status`, `call`, `stop`, `release`,
  `resume`. All POST, loopback Host, bearer launch token and a signed session key.
  `status` also returns binary health and macOS permission state.
- Standalone copy of pin + licenses: `electron/copy-assets.mjs` asserts them.

## Rules

- Integrity is proven at build time (https `github.com` URL, redirect-host
  allowlist, exact size and sha256, a single regular-file archive entry, Mach-O
  architecture). electron-builder re-signs the binary, so a runtime hash would be
  wrong; the runtime checks the code signature (packaged macOS), the regular-file
  and executable bit, and that `--version` equals the pinned version.
- A packaged app ignores `CORTEX_DESKDIVE_BIN`; only development honors it.
- Targets below `runtime-verified`/`version-probed` (`win-x64` today) are refused
  by the build unless `--allow-unverified` is given for a build that gets its own
  physical proof. Windows is not wired into `release-windows-local.ps1` yet.
- Use `deskdive mcp` only, never `deskdive run` (own Gemini Live voice, bypasses
  Cortex sessions, Stop and audit).
- macOS permissions belong to the parent app (Cortex), not to "DeskDive":
  Screen Recording, Accessibility and Input Monitoring. DeskDive only
  preflights them and never prompts.
- Per-session opt-in only, like the rest of computer control.
- One desktop, one owner: a second session gets `desktop_busy` until the owner has
  been idle 30 s; an idle owner is released after 2 min (child killed). A child
  that dies is restarted at most 3 times a minute (`deskdive_crash_loop`).
- Agents may call only `desktop_observe`, `desktop_act`, `overlay_annotate`,
  `session_status`, `session_stop`. `session_resume` exists only as the `resume`
  route, which also needs a second token (`deskDiveResumeToken`) the agent MCP is
  never given, so an agent cannot undo a user's takeover or stop. That token is
  not wired to the Next server yet (Phase 4).
- DeskDive pushes nothing when the user grabs the mouse; the host polls
  `session_status` while a child lives and emits `state`/`released`/`exited` to
  `host.onState` listeners. While paused, observe and act are both rejected.
- Errors are stable codes: `screen_recording_denied`, `input_control_unavailable`,
  `session_not_active`, `desktop_busy`, `deskdive_unavailable`, `deskdive_call_timeout`.
- The child gets an env allowlist only (no Cortex tokens or provider keys).

Verify: `bun run verify:deskdive` (resolver, host, bridge and existing bridge
tests with a fake server, plus pin/prepare checks). With the real archive:
`node scripts/verify-deskdive.mjs --live`. With the real binary through the host
(needs Screen Recording for the launching app, touch nothing while it runs):
`node scripts/verify-deskdive-live.mjs`.

## Agent-facing MCP server (Phase 3)

- `scripts/computer-mcp/deskdive-server.mjs` (started through `launcher.mjs`) holds
  no native code; `deskdive-tools.mjs` calls the bridge `call` route.
  `computerControlSpawnSpec(..., { computerBackend: 'deskdive' })` selects it, only
  with Computer opted in and a provider that reads images (claude, codex); every
  other case keeps the CUA server. The default is `'cua'`.
- Tools: `desktop_observe` (default `max_size` 1280x800 to bound tokens),
  `desktop_act`, `overlay_annotate`, `session_status`. Never `session_resume`.
- Policy before any call (`deskdive-policy.mjs`): exactly one known action key;
  `update` refused; destructive key chords (logout, quit, ctrl-alt-delete) and
  shell-pattern text refused; text capped at 4096; the per-session stop file
  (`CC_STOP_FILE`) is honored; mutating actions rate limited (10/s, 300/min);
  key/text refused while the OS-front app is Cortex (`CC_DESKDIVE_PROTECTED_APPS`,
  read with `lsappinfo` on macOS because DeskDive's `active_window` is unreliable;
  no-op where the front app cannot be read, e.g. Windows).
- Every `desktop_act` is appended to the hash-chained `computer-control.jsonl`
  with the action kind, never typed text.
- Toggling Computer off calls `releaseDeskDiveSession` (stop, then kill the child).
- DeskDive's own Confirm gate is not relied on: it needs a planner model.

## Session wiring (Phase 4)

- Setting: `SessionSettings.computerBackend` (`'cua'` default, `'deskdive'`),
  validated in `PATCH /api/session/[slug]/[sessionId]` (`settings.computerBackend`).
  Read only while `computerControl` is on. Enabling Computer with DeskDive does not
  provision the CUA driver.
- Effective backend = `effectiveComputerBackend(provider, setting)`: DeskDive only
  for claude and codex (it is pixels only); every other provider silently keeps CUA.
  `computerControlSpawnSpec` resolves it from the persisted setting by session id
  unless an explicit `computerBackend` option is passed.
- Instructions follow the backend: `surfaceContextBlockFor(surface, backend)` and
  `computerInstructionForTurn({ computerBackend })` swap the CUA text for the
  DeskDive text (observe, copy envelope, normalized coordinates, never resume).
- Codex auto-trusts the four DeskDive tool names on server `computer_control`
  (`DESKDIVE_TOOL_NAMES`, `isHostTrustedMcpElicitation`), like `computer_use`.
- Jarvis `control_task` `stop` halts DeskDive at once (`stopDeskDiveSession`, no
  child is started); `stop_call` and `end_call` release it (stop, then kill).
  Owner key is `provider:sessionId` (slug is not always known to a fresh relay).
- Resume is user intent only: `deskdive:status|stop|resume` IPC
  (`electron/deskdive-ipc.js`), accepted from a trusted Cortex renderer. The HTTP
  `resume` route stays closed (no token is configured).
- Known gap: nothing pushes `paused` to the speech model. The executor learns it
  from the `session_not_active` tool error and reports it in its reply. The live
  computer-use preview card is CUA-shaped and is not shown for DeskDive calls.

## Chat HUD controls (Phase 5)

- `components/chat-hud/ChatHudComputerUse.tsx` renders `DeskDiveControls`
  (`components/computer-backend/`) at the top of the Computer panel for a durable
  HUD session whose provider is claude or codex, and only when the window's preload
  carries `claudeSessions.deskdive` (`electron/chat-hud-preload.js`). A HUD draft stays
  on CUA until it becomes durable. `useComputerBackend` persists the choice with the
  ordinary session settings PATCH, rolled back on failure.
- Choosing DeskDive stops the icon depending on the CUA driver install state, so it
  never triggers the CUA auto-install. Switching back restores the CUA states.
- Readiness (`deskdive:setup` IPC): bundled binary health (no path is sent to the
  renderer), Cortex's Screen Recording and Accessibility grants, and Input Monitoring
  from `deskdive doctor --json` (`electron/deskdive-doctor.js`, run on demand,
  cached 10 s, clean env). Input Monitoring is DeskDive's takeover detector; without
  it a user grabbing the mouse is not noticed. Only a known denial blocks; `unknown`
  never does. Accessibility and Screen Recording rows open the existing
  `chatHud.revealSetup` panes; Input Monitoring uses `deskdive:reveal-input-monitoring`
  (a closed action that opens only that pane).
- While DeskDive is selected and Computer is on, the HUD polls `deskdive:status`
  every 1.5 s (answered without starting a child). `paused` turns the icon amber
  and shows Resume; `terminated` shows Resume too; a live session shows Stop.
  Resume and Stop are the `deskdive:resume|stop` IPC (user intent).
- Strings: `chatHud.*` in `messages/{en,vi,fr}.json`.
- Not verified in a running app: the panel was rendered server-side with a mocked
  bridge only; the HUD window, preload and a real pause/resume cycle have not been
  exercised, and it is unconfirmed that the HUD target's `sessionId` equals the
  session id a Jarvis executor uses for the DeskDive owner key.

## Chat window picker

`components/computer-backend/ComputerBackendPicker.tsx` sits under the Computer
toggle in the chat composer's tools menu (CUA / DeskDive / OpenAI, hidden when the
provider has only one). A durable session persists it with the settings PATCH; a
draft keeps it locally and sends `computerBackend` to `POST /api/session/new`,
which writes it to the turn's settings row before the provider spawns. The picker
only chooses: DeskDive readiness, pause/resume and permission rows are still
HUD-only.

## Computer backends

`computerBackend` is a per-session choice, defaulting to `cua`. `effectiveComputerBackend(provider, requested)` reduces it to what the provider can use, and `computerBackendsFor(provider)` feeds the chat picker and the HUD selector. A stored `nutjs` value from an older build reads as `cua`; Nut.js is no longer selectable (`server.mjs` still uses it internally).

| Value | What drives the machine | Providers | Spawn |
|---|---|---|---|
| `cua` | Cortex's CUA driver | all | `cua-server.mjs` on HUD turns, else legacy `server.mjs` |
| `deskdive` | bundled DeskDive CLI | claude, codex | `deskdive-server.mjs` on every Computer turn |
| `openai` | Codex's own Computer Use plugin | codex | none: `computerControlSpawnSpec` returns `null` |
| `skydive-reverse` | bundled Skyreverse client (`native/skyreverse`) | codex | `skydive-reverse-server.mjs` |

Rules:
- A Codex session that never picked a backend defaults to `skydive-reverse` on macOS only when the ChatGPT plan name contains "pro" (`isDivePlanEligible`, the same rule as the Dive button). Every other or unknown plan stays on `cua`. An explicit choice still wins.
- Picking `skydive-reverse` on a plan without "pro" (or an unreadable plan) is refused with the plan named: the pickers ask `/api/computer-backend/skyreverse` first, and both session routes answer 403 `skyreverse_plan`. A stored pick on a known ineligible plan runs `cua`.
- If Skyreverse itself fails before touching the screen (account refused, reservation or auth error, client will not start), `run_screen_task` records a marker in `~/.cortex-ai-sessions/skydive-reverse-entitlement.json` and `availableBackend` runs `cua` from the next turn, explicit picks included. A refusal holds 24 h, an outage 10 min; picking Skyreverse again clears it. A failed screen task, a macOS permission error or Stop does not switch.
- A non-`cua` choice is honoured on every Computer turn, not only HUD ones. Falling back silently put a chat-window DeskDive session on Nut.js and crashed the app in `libnut`.
- Spawn-time lookup uses `findSessionSettings(provider, sessionId)`, which also sees the provider-scoped rows the HUD writes. An id present under several providers resolves to `cua`.
- Only `cua` provisions the shared driver (PATCH opt-in and turn start).
- Whenever Cortex supplies a computer server, the Codex app-server is started with `OPENAI_COMPUTER_PLUGIN_DISABLES` so the OpenAI plugins do not compete for the job, and with `notify=[]` so the OpenAI turn-end hook cannot raise a macOS Automation dialog over the screen being driven. With `openai` no server is supplied and the plugins stay on.
- `openai` uses generic surface and realtime instructions that name no tool.

## Speed guidance (measured 2026-12-18)

A DeskDive turn spends about 61% of its time in model thinking between tool calls (5-8 s each), 26% writing the final answer, 9% in tools (observe 0.3-0.7 s, click/scroll 1.2-2.0 s) and 3% in Cortex. The prompts therefore ask for fewest model turns:
- Run observe, up to five actions and a final observe in one script when the model can call tools from a script, pass the newest `envelope` and a new `command_id` to each action, and stop at the first error.
- Re-observe once after the last action of a sequence, not after every action.
- Finish with one short sentence in the user's language.

Model choice is unchanged: it follows the session model, reasoning and the Codex Fast setting. On 2-run samples `gpt-6-luna` with low reasoning cut thinking per step from about 5.9 s to 4.9 s, and Fast to 3.3 s, at the price of more extra steps on multi-step tasks and higher quota use. About one run in five ended `paused` on every configuration; that is a reliability issue, not a speed one.

## Pause between turns and sending a message

DeskDive treats any real mouse movement as a takeover, including while the agent is idle between two turns, and a paused session rejects every call (`state: paused`) until the user resumes it. Moving the mouse to focus the composer therefore paused the next turn (seen 2026-12-18 on a user session: 26 s idle, then `paused` on the second call of the next turn).

Sending a message is the user's intent to continue, so `resumePausedDeskDive` (`components/computer-backend/resumePausedDeskDive.ts`) runs in `SessionsApp.sendMessage` just before a local CLI turn is posted: it reads `deskdive:status` and calls `deskdive:resume` only when the session is `paused`. A session the user stopped (`terminated`) is left alone, it waits at most 1.5 s, and any failure lets the turn start as before. It reaches DeskDive only through the renderer IPC, so the agent still cannot resume. The main window preload (`electron/preload.js`) exposes `deskdive.status` and `deskdive.resume` only; setup and stop stay HUD-only.

Voice turns (Jarvis in the chat view) never pass through `sendMessage`: the server dispatches the executor. `ChatComposer` therefore calls the same `resumePausedDeskDive` on the realtime events `input_audio_buffer.speech_started`, `turn.done` (user) and `delegation.created`, only when the call has computer control. Seen 2026-12-18: voice turns 3 and 4 of a chat-view session failed with `state: paused` on their first call.

Chat HUD voice (fixed 2026-12-18): `registerMainMediaPermissionPolicy` allowed `getUserMedia` only for the main window (plus the concierge media window), so the HUD's Jarvis start failed with `NotAllowedError: Permission denied`; the composer read that as "Codex realtime unavailable" and silently fell back to local voice, which then showed a misleading MLX Whisper error. `chat-hud-main.js` now exposes `getWebContents()` and `main.js` adds it to `getAllowedWebContents` (same-origin, main frame, audio-only rules still apply). The fallback warning now logs `code`, `name` and `message`.

Not covered: a mouse that moves again during the turn.

## Batch tool and tool-call hygiene (measured 2026-12-18)

A real three-turn session showed avoidable calls: a key chord sent while Cortex was in front (refused, ~5 s lost), a call that only re-observed after the error, a script that threw after the first action because DeskDive's `desktop_act` result carries no new `envelope` (so the agent repeated the action), and a probe that printed the tool description.

- `desktop_act_batch({actions:[...]})` (`scripts/computer-mcp/deskdive-tools.mjs`, 1 to 8 actions) observes once for the envelope, runs each action through the same path as `desktop_act` (destructive-input policy, guard/stop file, per-action front-app check, rate limit, audit line per action), stops at the first failure, and returns a summary `{ran, of, statuses, error?}` plus a fresh screenshot. A stale-looking rejection re-observes once and retries that action. `session_not_active` is reported as such, never retried.
- A single `desktop_act` whose result is `uncertain` and has no picture now gets the current screenshot attached, so the agent does not repeat the action just to look.
- Prompts (`DESKDIVE_PRIORITY_LINES`, realtime instructions) now point to the batch tool, say that keys/text need a click on the target window first when Cortex is in front, and prefer `target:{query}` over fixed coordinates.
- The envelope reuse inside a batch relies on DeskDive accepting one observed envelope for consecutive actions with new `command_id`s; verify with the live benchmark after any DeskDive upgrade.

- Observe-first removed (2026-12-18): prompts say to call `desktop_act_batch` directly when the steps need no picture; `desktop_observe` first only to choose coordinates or to answer from the screen. Saves ~4 s per turn when the agent skipped nothing else.

## Confirm gate (`reviewing`)

DeskDive freezes a destructive action (a key chord with `delete`/`backspace`, or `Enter` with a modifier, a shell-like text, or a click on a destructive label) in `Reviewing` until the user physically clicks `Confirm` on its HUD pill. MCP callers cannot confirm, bypass or resume it (upstream `SECURITY.md`; `resume()` returns `Blocked` while reviewing), and Cortex deliberately does not try.

- Cortex runs DeskDive `--headless` (decision 2026-12-19), so the pill, and with it Confirm, never exists: a gated action can not be done through DeskDive. Without `--headless` the pill appears at the top centre of the main display with Confirm, Cancel and Stop and the review cancels itself after about 20 s (verified on v0.3.0); that is the option to take if gated actions must work.
- The tools say so: a batch stops at the gated action and returns `awaiting_user_confirm: true`; later calls fail with `session_not_active (state: reviewing)` and a note that the action was held and not done.
- The prompts (`lib/surface-context.ts`, `lib/voice/realtime-executor-context.ts`) tell the agent to say that in one sentence and wait.
- The HUD button turns amber and its panel shows `deskDiveReviewing` plus Cancel-the-action (`session_stop`, which works from `Reviewing`). The review also expires by itself after about 20 s and the session then shows as paused (Resume).
- Seen 2026-12-18: a "delete the draft" request left a session in `reviewing` while the agent could only answer "waiting for review".
