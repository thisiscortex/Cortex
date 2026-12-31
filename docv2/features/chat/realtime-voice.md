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

## Claude native voice

A Jarvis call can speak through Claude's own voice service or Codex Realtime.
The voice provider handles the call; the chat's provider still does the work.

Codex Realtime is the default on every chat, whatever its provider.

| Signed in | Jarvis speaks with |
| --- | --- |
| Codex and Claude | Codex Realtime; Claude voice if it cannot start |
| Claude only | Claude voice, plus a hint to sign in to Codex with a ChatGPT Plus account |
| Codex only | Codex Realtime |

The default is the app setting `voiceProvider` (`codex`, the default, or `claude`),
changed in Settings or with the `cortex` MCP tools `voice_provider_get` /
`voice_provider_set`. A running call polls `api/voice/provider` and restarts on
the new one. The stage only shows an icon for the service in use.
`voiceMode: stt-tts` still means local voice, and a strict `codex-realtime`
setting keeps a `codex` default from falling back. Otherwise a provider that
cannot connect hands over to the other one; the icon shows the one in use.

- `packages/claude-voice` owns the frames, the call socket and the setup and host
  marks. CallBot vendors a copy of it (its `scripts/sync-claude-voice.js`), so
  change the protocol there. It also carries a macOS cookie reader that only
  CallBot uses; Cortex keeps `lib/claude.ts`.
- `lib/voice/claude-native/`: thin server wrapper, renderer client, provider
  order. `app/api/voice/claude/{start,events,task,stop}`.
- Node holds the `claude.ai` WebSocket with the Claude Desktop login cookies
  (`getCookies()`); audio runs renderer to Claude over WebRTC.
- A delegated `agent.task` is sent as an ordinary chat turn
  (`useClaudeVoiceCall`), so approvals, transcript and Stop are the chat's own.
  `VoiceTurnOptions.onReply`/`onApproval` mute local TTS for those turns.

- Spoken lines feed the same live transcript as Codex calls and are saved to the
  chat's voice history once the chat has a session (`api/voice/claude/history`).
  Live Claude lines carry `spokenAt` and are placed by time, because the turns
  delegated to the chat have no voice anchor.
- Each call opens with one typed `user_message` setup turn (`call-setup.ts`):
  who the voice is, the chat it works for, the names (only) of its MCP servers
  (`agent-tools.ts`) and the call controls. The model follows a turn of the
  conversation, unlike a silent `agent.message`. The turn, its reply and its
  states are dropped server side, and the renderer stays muted both ways until
  `ready` (8s at most).
- The voice model has no tools, so a control is the model answering with its
  fixed sentence ("Switching to Turbo."), accepted only as the whole first
  answer to the user. This is what covers misheard names.
- `voice-command.ts` still matches the recognised words first, when a control is
  the whole utterance: end call, open Jarvis Live, Turbo / Jarvis normal,
  computer use and its provider, mute, deafen. The name after a control verb is
  matched by sound ("Chavis Life" is "Jarvis Live"). A short utterance ending in
  "Jarvis Turbo" or "Jarvis normal" picks that mode even when the verb is
  mangled. A control runs once, whichever path sees it. Computer changes need a
  chat that already has a session.

The endpoint is private and undocumented: a Claude Desktop or web release can
break it without notice, and it needs a signed-in Claude Desktop.

Verify: `bun run verify:claude-native-voice` (offline frames), typecheck, and a
real call for connection, delegation and audio.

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
(`computer_control_off`). The legacy Dive start (View > Dive) waits for confirmation before
starting. The speech connection itself has no desktop tools.

Jarvis checks the settings owner at transcript arrival, executor handoff and
before dispatch. Ownership moves from the draft to the canonical chat with
continuity. Enabling applies on the next handoff. Disabling uses the session
Stop path immediately. Only HUD and Dive request the CUA mutation path.
Business calls never inherit this opt-in. For diagnostics compare the saved
setting, the executor flag and the `turn.tools` MCP inventory before diagnosing
an OS permission error.

### Switching computer use by voice or agent

Computer on/off and the provider (CUA, DeskDive, OpenAI, Skyreverse) can be changed two ways. "Jarvis Turbo" or
"Turbo" means the voice on Skyreverse (`skydive-reverse`); "Jarvis normal" means CUA. The provider is one app-wide
choice (`settings.computerBackend`), like Computer on/off; a session row only matters until the first pick.

- Typed agent turns: `cortex.session_settings_set` takes `computerControl` and `computerBackend` (one approval card;
  applies from the next message). Voice executor turns do not get this tool.
- Jarvis voice: the relay tool `computer_use_settings` (`lib/voice/voice-computer-settings.ts`) saves through the session
  PATCH route with no approval card. Screen actions keep the session's permission mode.
- Jarvis Live: `switch_to_turbo` needs computer control on and an eligible plan. It ends the call and closes the HUD.
  A Codex chat that opened Jarvis gets Computer on, Skyreverse and its voice back; otherwise a new Codex chat opens
  with its voice. No request is carried over: Turbo asks what to do.
  `switch_to_normal` hands over the same way to Jarvis voice on CUA, on any plan. When Live was not opened by a
  chat's voice, both hand over to the chat on screen, and to a new Codex chat only when there is none.
  Leaving Live is the user's call: once an action fails, `switch_to_turbo`, `switch_to_normal`, `close_hud` and
  ChatGPT's own hang-up are ignored until the user speaks again (`service.js`).
- Jarvis voice (and Turbo) may call `cortex.mcp_list` to list the provider's MCP servers; adding or removing one
  still needs a typed turn. Call Concierge tools are typed-turn only.

The voice panel and the Jarvis HUD name the mode with a coloured badge
(`JarvisModeBadge`): Jarvis Voice, Jarvis Turbo (computer use on Skyreverse) and
Jarvis Live. The panel follows the backend the server reports for the call, since
a chat not saved yet can run Skyreverse while its picker still reads CUA.

## Jarvis Live (experimental, on by default)

The HUD has a shield switch, "Block clicks on Cortex", off by default. Off,
Jarvis Live clicks and types on Cortex windows like on any app, which includes
the controls `ui_click` marks "user only". On, raw input on a Cortex window is
refused and the model uses `read_ui` and the `ui_` tools. The choice is stored in
`jarvis-live.json` and applies to a running call. `cortex_click_block` changes it
by voice in Jarvis Live, and through the `cortex` MCP from a chat or normal Jarvis.

A voice call that also sees the screen and calls computer tools itself:
`electron/jarvis-live/` (main), `lib/voice/jarvis-live/client.ts` (media) and
`components/chat-hud/JarvisHud.tsx` (the HUD itself) with
`JarvisBar.tsx` (the toolbar at the bottom: message field, start, stop, turn off). It registers unless
the app runs with `CORTEX_JARVIS_LIVE=0`, which leaves the Chat HUD unchanged.
Until it is set up, the HUD shows one
question (`JarvisSetupCard.tsx`): "Allow all and start" or "Talk only". Either
answer installs the Computer Control driver if needed, sets up the account and
starts the call; once set up, every HUD opening starts the call by itself.
"Allow all" sets the connector link to `apps_privacy_control: full_access`, so
ChatGPT asks for no approval; anything the model reads on screen can then steer
input unreviewed. With "Talk only" the call is vision-only: tool calls do not run, Start
says so, and the toolbar's "Run without asking" toggle turns control on or off
before a call. The choice is kept per account and reapplied to
a new link. Once the connector exists, changing it is a local setting with no
setup step; a link that was given full access keeps it on the account until
Jarvis is turned off. An
update that changes the tool list needs a new connector: it is made at launch,
and the old one is deleted in the background (ChatGPT takes many seconds over
it), so a call does not wait for that. When a
tool is refused during a call because of this, the notice offers "Allow full
control": it ends the call, turns control on and starts a new one in the same
conversation. The call takes no
typed messages (every `relay_message` shape tried was ignored). While a call is up the HUD shows a red screen-sharing badge. Without the macOS Accessibility and Screen Recording grants the HUD shows
`JarvisPermissionCard.tsx` and starts the call once both are given. Opening the
Jarvis HUD hides no window; closing it by any route opens its conversation in
the chat view, voice turns included. It uses private OpenAI endpoints with the Codex token, sends screen video
to OpenAI, and calls stay in the user's ChatGPT history.

**Cortex's own window and the Internal Browser** take no screen clicks or keys
(`hands.js`). The model operates them through `electron/jarvis-live/app-ui.js`,
which runs inside Electron: `read_ui` (where `cortex` or `browser`) returns the
controls as a numbered list (including rows that only have a click handler, found
by their pointer cursor) plus the text on screen now (not what is scrolled away or
under a dialog), and `ui_click`, `ui_type`,
`ui_press` and `ui_scroll` act on those numbers with `sendInputEvent`, so the
model understands the screen as text rather than from the video.
`browser_open` loads an http(s) page in the Internal Browser. `read_ui` also
works in a vision-only call; the rest need computer control, and Stop applies.

Jarvis can press agents' approval, plan and question cards (the owner's choice),
so with computer control on, a command can be approved by voice, or by a model
misled by text on screen, with no further prompt. What stays the user's
(`USER_ONLY`): the permission mode control, `role="alertdialog"`
confirmations, password, one-time-code and card fields, and anything marked
`data-user-only`. These are listed as "user only" and refused for click, type
and keys. Add `data-user-only` to any new control that must stay the user's;
Cortex Builder's publish and build-retry buttons carry it, keeping its "only your
click publishes" promise. Everything else is
reachable, including sending a chat message to an agent, so with computer
control on, text on screen can steer it unreviewed.

Cortex's menu bar is native, so neither screen clicks nor `read_ui` reach it. `cortex_menu` (`app-menu.js`)
lists it and presses items from inside Electron; Quit, Hide, Edit and developer roles, Close window, Chat HUD and
Dive are left out. Check for Updates answers in words instead of opening its native dialog, and installs only with
`confirm: true`.
Naming a menu itself (for example `Cortex` or `View`) opens it on the macOS menu bar through CuaDriver `invoke_menu` and leaves it open until the user asks to close it (`close: true`), until the next click or key press, which closes it first, or until the call ends; the driver service accepts only a one-label path, so it cannot press an item. Normal Jarvis and typed chats have the same `cortex_menu` through the Cortex MCP (`/api/cortex-tools` → the desktop host → Electron main); their computer control is separate, so it does not close an open menu first.

Besides the main window, `read_ui` lists other open Cortex windows (app windows,
chat popups, About) and takes their number as `window`; `windows.js` decides which
those are: visible loopback pages, never the Jarvis HUD, the pet or a sign-in page.
Embedded panels (iframes) are read too, in Cortex windows and in Internal Browser
pages. Window input does not reach a panel running in its own process, so clicks,
typing and keys there go through the DevTools protocol, after checking that nothing
covers the spot; they need developer tools closed on that window. Frames whose
address is a robot check (CAPTCHA, Turnstile) are not read: only the user passes it.
`ui_drag` moves a numbered control onto another (rows that are HTML drag-and-drop
get the drag events, in the same panel) or by an offset (resize bars, sliders).
`ui_click` with `right` opens a context menu (session and folder delete, rename).
A native `confirm`/`alert` would freeze the page unread, so while Jarvis clicks or
presses a key it is answered in the page: cancelled and reported back, unless the
click was sent with `confirm: true`. A click that would open a file picker (an OS
window Jarvis cannot operate) does not open it; the user picks the file.
OS `click`/`drag`/`scroll` are refused wherever such a window is on top, focused
or not: macOS spends the first click on an unfocused window on focusing it (the
update notice that would not close), and it would bypass the user-only controls.

Not covered: panels nested inside another panel, dragging files in from outside
Cortex, and robot checks.
The voice model can still answer a screen question from the video without calling
`read_ui`, and nothing can force it. Keep the connector description about controlling
the computer: rewording it was followed by calls that refused to use any tool.

**The HUD is its own feature** with the flag on: `CmdOrCtrl+Shift+H` is a global
shortcut (`startJarvisLive` in `electron/main.js`) that opens or closes it over
any app, via `toggleJarvis()` in `electron/chat-hud-main.js`. It loads
`?cortexWindow=chat-hud&mode=jarvis` (`app/page.tsx` renders `JarvisHud`), has no
provider/session identity, hides no window while open, and does not mount
`ChatView`. It needs a ChatGPT account: `status().account` is `signedIn` or a
`notSignedIn` / `apiKey` reason (Codex `auth.json` `auth_mode` must be
`chatgpt`), and the HUD shows a gate card until that is true.

**One conversation for text and voice** (`electron/jarvis-live/conversation.js`),
like the ChatGPT mobile app. Typed text is an ordinary ChatGPT turn
(`POST android.chat.openai.com/backend-api/f/conversation`, SSE) in the stored
conversation. Before that turn the main process obtains the Android Sentinel
chat-requirements token, sends the stable per-install Android device headers,
and uses the fast text model rather than `auto` (which can route a one-line HUD
message to a long reasoning turn). The SSE reader supports full snapshots,
abbreviated append events and patch batches, and finishes on
`message_stream_complete` instead of leaving the HUD on an indefinite ellipsis.
A call continues it: the session config carries `conversation_id`
and `parent_message_id` (the head read back with `GET conversation/{id}` just
before; a missing head or a stale one ends the call with `goodbye
internal_error`). `startup_telemetry` / `conversation_update` events keep the
stored head current. Typing is refused during a call, and typed replies are
ChatGPT's: they have no Cortex tools. While a typed turn streams, Cortex polls
the connector so an attempted computer tool receives an immediate refusal
instead of leaving the turn pending. The HUD shows only the latest typed exchange,
no message list. Its close button (stops a running call first) sends
`chat-hud:close` with `openConversation: { id, title }` from
`jarvis-live:conversation`; the main process accepts it only from the Jarvis HUD
with a UUID id, then focuses the workspace and sends `chat-hud:open-conversation`.
`useOpenHudConversation` in `SessionsApp` opens it as a ChatGPT web conversation
(`/api/codex/conversation/{id}`), where spoken and typed lines interleave in full.
Closing with the shortcut opens nothing. The Jarvis HUD is 460x216 by default and
remembers its own position (`jarvis-hud-state.json`). During a
call the `move_hud` tool sends it (or its folded dot) to a corner, edge middle or
the centre of a screen, counted left to right; it needs no computer control. At a
screen's top edge the bar is drawn at the top of the window and content grows
downward.

The HUD is one bar: during a call there is no orb, caption or transcript. Above
it only the latest typed exchange shows (plus setup, permission and notice
cards). The empty part of the window passes clicks through
(`useChatHudClickThrough`), and every part that is left drags it
(`useJarvisWindowDrag`, pointer based; a written message field selects instead).

**Turned on by the chat's Jarvis voice** (Codex and Claude chats): each spoken or typed
line goes to that chat as it is said (`chat-hud:jarvis-line` →
`PUT /api/voice/jarvis-transcript` → voice history, one row per line id, rewritten
while it grows), and the chat view reloads its saved voice history. Closing the
HUD then adds one record with the transcript and actions that the model reads and
the chat does not show (`talk-note.ts`: a `<jarvis_live_record>` block in Codex,
a voice-call record in Claude through `claude-voice-talk.ts`), so nothing shows
twice, and resumes the voice call with "Welcome back to Jarvis voice.".

IPC, replying `{ ok, value | error }` to trusted renderers only:
`jarvis-live:status|enable|disable|start|frame|signal|datachannel|stop|send|conversation`,
plus `jarvis-live:event` (tool, message, error, stopped…) pushed to the window
that owns the call, or else the window that last asked. Only that window
may signal, forward the datachannel or stop; closing or navigating it ends the
call.

- `enable` registers one tunnel per install and one account connector, named
  with a random suffix because names are unique per account. ChatGPT offers the
  model every connector of the account, so each setup and call deletes the
  other `cortex-jarvis-live*` ones (one computer at a time). Tunnels cannot be
  deleted with the account token (needs a platform admin key); ids are
  kept in `jarvis-live.json` under userData. `disable` removes the connector.
- Creating a connector needs the tunnel to be polled, or ChatGPT answers 424.
- The tunnel is polled during a call, while creating a connector, and while a
  typed turn streams so out-of-call tool attempts fail closed without hanging.
- Vision only is enforced in `service.js`: ChatGPT was seen running tools
  without asking on a link at its default, so a call started with control off
  refuses every tool but `stop_control` itself.
- A tool command runs only if this call's datachannel announced the same tool
  and arguments, once. The connector is account-wide, so this is the boundary.

- Tools (`mcp.js`, whose descriptions are all the model is told): `open_app`,
  `press_key` (with shortcuts, `keys.js`; lock and log-out chords refused),
  `type_text` (`submit` presses return), `click` (double, right), `drag`,
  `scroll`, `stop_control`. `open_app` matches the spoken name against installed
  apps (`apps.js`). On macOS it uses registered `.app` bundles and `open`; on
  Windows it reads the Start-app registry with a fixed PowerShell command,
  launches the selected AppID through `shell:AppsFolder`, waits for a matching
  CuaDriver window, and brings it to the front. Password, security, settings and
  Cortex-owned surfaces are refused on both platforms. Tool descriptions and
  shortcut examples are selected for the host OS; legacy `cmd+` model output is
  translated to `ctrl+` on Windows.
- With several displays the one video is a canvas of all of them, placed as they
  sit (`screens.js`; at most 1440 on an edge and 1.4 million pixels, because
  the model shrinks larger pictures and then answers in shrunken coordinates).
  Tool coordinates are pixels of that picture, so the video track is `detail`
  with `maintain-resolution`: WebRTC would otherwise start a large picture at a
  quarter of its width and the model's coordinates would be off by that factor. There is no screen switching: the
  voice model receives new frames only with the user's next words, so it could
  not look at another display in the middle of a task. Adding or removing a
  display ends the call. A click or drag on a display other than the focused one
  first raises the window under the point, since macOS would otherwise spend the
  click on focusing it.
- Input goes through the installed CuaDriver at desktop scope, in pixels of the
  main display's scale from its top-left corner (other displays lie outside it,
  possibly negative), so the driver must be installed. It refuses to move the pointer onto an app
  that is not in front; that window is raised, the guards run again and the
  input is retried once. No bridge route exposes this path.
- The driver's socket is under the data directory. macOS caps socket paths near
  104 bytes, so a very deep `CORTEX_DATA_DIR` stops the daemon from starting.
- Stop: `Cmd/Ctrl+Alt+.` ends the call, the mouse in the top-left corner or the
  model's `stop_control` ends control only. A call does not start if the
  shortcut cannot be registered.
- Input is refused inside a focused Cortex window, and on macOS while a sign-in,
  permission or System Settings window is in front.
- Screen capture is granted only to the window that owns the call, main picks
  the source.
- ChatGPT may ask to approve a tool call (seen for `type_text`). Cortex cannot
  answer it; the action does not run.

A typed chat request opens it through the `cortex` MCP tool `jarvis_live_open`
(the `cortex-jarvis-live` connector answers only during a live call). No chat is
waiting for that transcript, as with the shortcut.

Verify: `bun run verify:jarvis-live`.

## Dive launches the real Skydive (macOS and Windows)

Dive is an item of the app's View menu, next to Chat HUD; it sends `view:toggle`
`dive` to the workspace composer, so a chat must be open.

When OpenAI's Skydive is installed (`~/.codex/skydive/Skydive.app` or the copy
inside ChatGPT.app on macOS; the `OpenAI.Codex` packaged Skydive app on Windows),
View > Dive no longer starts Cortex's own realtime voice call.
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

The Computer opt-in may be toggled while a call is still starting: the start request reads the latest composer value, and a draft start also honors a toggle already saved on its draft row.

### Dive screen task transcript and monitoring

Each daemon-driven `run_screen_task` writes `<state>/logs/dive-transcripts/<start>-<taskId>.jsonl`
(prompt, commands, model messages, final `outcome`/`report`). It contains typed text:
owner-only files, newest 200 kept. The CLI fallback lane does not write one.

Skyreverse advertises drawing support for tasks that request a completion report.
After checking the updated screen the model should send a separate annotation,
even for a single typing request. Only a ready `computer.label` or `computer.ink`
with tool `text1` starting with `TASK_DONE:` or `TASK_FAILED:` ends the task.
Annotations do not count as desktop actions. Neither typed text nor an
`input.accepted` reply can confirm task completion.
For screen tasks requesting `TASK_DONE:`, after an acknowledged batch and 7 seconds
of silence, native Skyreverse sends one status reminder on the same data channel.
The transcript records it as `outcome.request`. This does not replay the original
request or reset the idle clock. Each warm follow-up gets its own reminder budget.
If the model goes silent for 20 seconds after a command without a label, the outcome
remains `unconfirmed`. Do not report success or automatically replay the action.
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

The [native client](../../../native/skyreverse/README.md) runs the Codex screen backend.
On macOS use `native/skyreverse/tools/build-release.sh` then `bun run prepare:skyreverse`.
On Windows x64 the Electron afterPack hook builds the locked crate, checks the PE architecture,
and runs the packaged `resources/skyreverse/skyreverse.exe --help`. For development run
`cargo build --locked --release` in `native/skyreverse` before starting Cortex.

Windows requires an explicit Skyreverse selection. A new Codex chat with Computer on
persists this choice before notifying the UI that the session can be reopened, even if
the first turn later stops. The choice is scoped to the Codex home and session.
When editing permissions for an older chat, the first scoped PATCH preserves its
explicit compatible backend. Without an executable the picker omits it
and the server uses CUA without rewriting the stored preference. MCP workers and the voice
relay share one randomly named local pipe per host. If the pipe fails, the task fails without
starting a second driver. Stop cancels the task and disconnects its owner. Jarvis Live has
its own CUA tools and View → Dive launches Skydive separately. Neither path proves this
backend drove the desktop. See [Windows verification](../../verification/skyreverse-windows.md).

### Direct screen task

The relay also offers `screen_task` (`lib/voice/direct-dive.ts`, on unless
`CORTEX_VOICE_DIRECT_DIVE=0`), which runs Skyreverse without a Codex executor turn. It runs only on
macOS or Windows x64, with Computer on, a permission mode that skips approvals, and Skyreverse
as the session’s computer backend (entitled default on macOS or explicit choice). It stops with the voice stop controls.

It takes screen work that needs no files or shell: actions, drawing, describing or judging what is
on screen, and checking or redoing it. With `look: true` Dive's report is the answer even though
nothing was clicked; otherwise a `done` with no actions stays `unconfirmed`. A later handoff of the
same spoken turn carries only the words since the previous one, so `relay-handoff.ts` keeps the
whole sentence and hands it out once.

One screen task runs at a time (`DirectDiveLane`). A later one, including a `control_task` steer,
waits its turn; `execute_task` waits for the lane too. The same words for the same spoken turn
never run twice (the model can re-delegate without new speech), and a follow-up that ran behind an
unfinished task reports that failure with its own result. `control_task` status reports the running task
and stop also drops the waiting ones. While an executor turn or a host dispatch of the same utterance
is driving, `screen_task` joins the executor path, and the Chat HUD host dispatch is skipped whenever
the direct task can run.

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
