# Cortex Handoff

Last updated: 2026-09-24

## Product Shape

Cortex is a Next.js and Electron desktop app for browsing and running
agent sessions. The main UI is `components/SessionsApp.tsx`, with chat rendering
in `components/ChatView.tsx`.

The app currently supports:

- Local Claude, Codex, Grok Build, and Antigravity CLI sessions.
- Claude.ai, ChatGPT/Codex web, and Cowork/Desktop conversation browsing.
- An Electron-native internal browser panel with selectable browser context,
  network/console diagnostic memory, OAuth popups, and storage clearing.
- Git and per-turn change review.
- A quick terminal panel.
- WhatsApp bot and subscriber controls.

Shared types live in `lib/types.ts`. Provider-specific local session parsing
lives under `lib/engines/`, with legacy Claude parsing in `lib/sessions.ts`.

## Current Chat Rendering Behavior

Completed assistant turns are grouped visually between user messages. The UI
shows the final assistant answer as the visible transcript content and hides
work details behind a collapsed `Worked for ...` row.

When expanded, the work row preserves the original event order:

1. Progress/commentary message.
2. Tool call that happened next.
3. Next progress/commentary message.
4. Next tool call.

This order matters. Do not render all progress messages first and all tools
afterward, because that loses the actual debugging/work sequence.

Live typed turns keep commentary and reasoning fully visible in chronological
order under a `Working for ...` status (`ActiveTurnRow`). Consecutive tool calls
and their descriptions share one counted, collapsed row, with the latest
description visible above it as progress. Expanding that group
reveals independently collapsible tool rows. Genuine prose and image entries
remain in place and split tool groups. Completed
turns fold the process behind `Worked for ...`; reopening shows reasoning
immediately, with tool groups still collapsed. Goal sessions follow the same
policy. Cortex-owned streams use `responding`; externally owned Codex turns use
a separate observer flag derived from persisted lifecycle events.
Claude thinking chunks now publish immediately and join by block ID in
`components/session-workspace/hooks/useLocalTurnRenderer.ts`, extracted from
the coordinator. Block completion does not replay the text; legacy providers
without a block ID keep their separate-row behavior.

## External Codex Turns

An open Codex session uses its rollout file as the supported synchronization
boundary for work started in the Codex desktop app or an IDE extension. The
session route exposes an opaque revision and fresh active-turn marker, while
`SessionsApp` performs a one-second conditional poll and reconciles the latest
page without regrouping chronological work.

Ownership must stay explicit:

- `responding` means Cortex owns the route/process and can Stop or steer it.
- `providerTurnActive && !responding` means Cortex is observing another Codex
  client.
- External observation disables Send, shows **Live in another Codex client**,
  and keeps work expanded, but must not wire Stop/steer to Cortex registries.
- A task switch or newly started Cortex send invalidates any older poll result.
- The continue route checks persisted activity before and at stream startup;
  `codex_external_turn_active` must restore the draft and remove the optimistic
  user row rather than leaving a phantom prompt.
- Unmatched lifecycle state expires after 24 hours so abandoned rollouts do not
  lock the composer forever.

Do not replace rollout polling with private desktop-app IPC. Public app-server
socket transports require an explicitly launched server and do not transfer
ownership of the already-running desktop task.

## Codex Phase Handling

Codex transcript messages can include a `phase` field:

- `commentary`: progress/status updates while the agent is working.
- `final_answer`: the final assistant reply that should remain visible.

`lib/engines/codex.ts` preserves this field on `ChatMessage.phase`. The chat UI
uses it to avoid showing progress text as the final answer. This fixed a bug
where a progress update such as "Signing verification passed..." could appear
as the last message instead of the actual final answer.

If future Codex transcript shapes add new phases, keep this rule:

- Prefer `phase === "final_answer"` for visible final content.
- Treat `phase === "commentary"` as work detail.
- If no phase exists, fall back to the newest non-progress assistant content.

## Tool Call Parsing

Codex transcript files contain both call events and output/status events. Only
actual call events should become `ToolUse` records.

Accepted Codex call types:

- `function_call`
- `custom_tool_call`
- `tool_search_call`
- `tool_call`

Ignored output/status types include:

- `function_call_output`
- `custom_tool_call_output`
- `tool_search_output`
- `mcp_tool_call_end`

This is important. A previous parser matched any type containing `tool`, so
output/status events were displayed as fake tool calls named `tool` with input
`{}`. The parser now uses an allowlist to prevent that.

`tool_search_call` is displayed as `tool_search` with its real arguments.

## Relevant Files

- `components/InternalBrowser.tsx`
  - Renders the internal browser panel, popup chips, passkey recovery banner,
    device toolbar, browser tools, action recorder, and diagnostics panels.
  - Sends internal browser commands through `/api/internal-browser`.

- `electron/internal-browser-main.js`
  - Owns the Electron `WebContentsView` browser, popup `BrowserWindow`s,
    internal browser bridge server, diagnostics memory, storage clearing,
    action recording, OAuth popup promotion, passkey fallback, and OAuth popup
    handoff.

- `electron/main.js`
  - Starts the internal browser controller and passes the Electron `session`
    module so browser storage can be cleared.

- `app/api/internal-browser/route.ts`
  - Web/API fallback route for the internal browser. In packaged Electron,
    commands are served by the Electron bridge.

- `components/ChatView.tsx`
  - Groups completed assistant turns.
  - Renders `Worked for ...` disclosure rows.
  - Renders chronological work activity entries.
  - Renders tool call cards, reasoning cards, and change cards.

- `app/globals.css`
  - Styles the browser panel/tools, popup chips, passkey warning, work
    disclosures, chronological progress rows, tool cards, reasoning cards, and
    change cards.

- `lib/engines/codex.ts`
  - Reads Codex rollout JSONL files.
  - Preserves `phase`.
  - Extracts only real tool calls.

- `lib/types.ts`
  - Defines `ChatMessage`, `ToolUse`, and message metadata shared by UI and
    parsers.

## Internal Browser Behavior

The packaged Electron app uses the native browser controller in
`electron/internal-browser-main.js`. Its bridge is normally available at:

```bash
http://127.0.0.1:3221/api/internal-browser
```

Useful checks:

```bash
curl -fsS 'http://127.0.0.1:3221/api/internal-browser?screenshot=0'
curl -fsS -X POST 'http://127.0.0.1:3221/api/internal-browser' \
  -H 'content-type: application/json' \
  --data '{"action":"diagnostics-summary","limit":80}'
```

Browser diagnostics are captured from the Electron webview itself. Network and
console events persist across navigations until explicitly cleared with
`clear-network`, `clear-console`, `clear-diagnostics`, or the Browser Tools
`Clear Data` action.

Agent DOM interaction uses `query-elements` to return a bounded, redacted list
with per-page refs such as `e7-3`. Prefer those refs over guessed coordinates;
full and in-page navigation invalidates them. Ref/selector actions re-query and
re-measure before dispatching real Chromium input, return 409 for stale,
detached, invisible, or covered targets, and never silently fall back to a
coordinate. `wait-for` and click/navigate `settle` accept one selector, text,
URL, load, or network-idle condition and cap at 10 seconds; a timeout returns
`matched: false`. Agent file upload remains disabled pending a host security
gate, and hover/select/drag are not recorded by Browser action recording.

Action recording:

- Browser Tools has an `Action Record` button. While active, it records browser
  clicks, scroll deltas, navigation URL/title, viewport size, and selected
  device metadata.
- Native user clicks and wheel scrolls are captured from
  `electron/browser-preload.js`. API/agent click and scroll commands are also
  recorded in the main process.
- Stopping the recorder creates a single structured context item with
  `kind: "action-recording"`. The item contains `startedAt`, `stoppedAt`,
  `start` and `end` page snapshots, device metadata, `actionCount`, `summary`,
  and ordered `actions`.
- Stopped recordings appear in both Context and Actions and remain temporary
  until the user presses `Save`. Actions merges those drafts with saved items
  by ID and exposes Save directly. Saved
  recordings are persisted under Electron `userData` in
  `internal-browser-action-recordings.json` and appear in the Browser Tools
  `Actions` tab.
- The action list is bounded and scroll actions are coalesced so long browsing
  sessions do not flood chat context. The final context summary still preserves
  click element selectors/text/attributes, scroll distance, URL, and viewport.
- Saved action recording cards expose a `Play` button. Replay navigates through
  recorded URLs and replays clicks/scrolls with coordinates scaled from the
  recorded viewport to the current browser viewport.
- Canceling the recorder discards the active recording without adding context.

OAuth behavior:

- Cross-origin OAuth navigations from the docked browser are promoted into an
  Electron popup window.
- Google passkey challenge URLs are detected in both docked pages and popups.
  The UI shows a passkey recovery banner when a popup reaches
  `accounts.google.com/v3/signin/challenge/pk`.
- `auth-fallback` targets the passkey popup first. It tries Google's visible
  "another way" control, then falls back to the Google identifier/options URL.
- When an OAuth popup reaches a terminal ChatGPT URL such as
  `https://chatgpt.com/`, the controller flushes the shared browser session,
  navigates the docked browser to that URL, focuses the docked browser, and
  closes the popup. This prevents authenticated ChatGPT from staying inside the
  popup after login.
- OAuth popup close protection is intentionally short. App-controlled close
  actions set `allowClose`, so popup chips and the passkey warning Close button
  can always close the popup.

Browser data clearing:

- Browser Tools has a `Clear Data` button.
- In Electron, this closes browser pages, clears selected context, clears
  diagnostics, and clears the persistent browser partition cookies, sessions,
  storage, cache, auth cache, code caches, host resolver cache, and shared
  dictionary cache where Electron exposes those APIs.

## Verification Checklist

After changing chat rendering or Codex parsing:

1. Run `bun run verify:external-codex-live` and `npm run build`.
2. Rebuild Electron directory output:

   ```bash
   CSC_IDENTITY_AUTO_DISCOVERY=false bun run dist:dir
   ```

3. Sign and verify the local app:

   ```bash
   codesign --force --deep --sign 'Apple Development: Example Name (XXXXXXXXXX)' \
     'dist-electron/mac-arm64/Cortex.app'
   codesign --verify --deep --strict --verbose=2 \
     'dist-electron/mac-arm64/Cortex.app'
   ```

   Use the exact identity returned by `security find-identity` if this local
   certificate name changes.

4. Reopen the app:

   ```bash
   open 'dist-electron/mac-arm64/Cortex.app'
   ```

5. Confirm the packaged app and internal browser bridge are listening:

   ```bash
   lsof -nP -iTCP:3221 -sTCP:LISTEN
   curl -fsS 'http://127.0.0.1:3221/api/internal-browser?screenshot=0'
   ```

6. Inspect a Codex local session with a long turn:

   - The collapsed row should show `Worked for ...`.
   - The visible text should be the final answer, not a progress update.
   - Expanding the row should show progress and tool calls interleaved in
     chronological order.
   - There should be no generic `tool` cards with input `{}`.
   - If the turn was started in Codex desktop/VS Code, Cortex should update
     without reopening, show the external-live label, disable Send, and expose
     neither Stop nor steering.
   - After the external turn completes, the activity indicator should settle
     and the composer should become available again.

Useful API check:

```bash
curl -fsS 'http://127.0.0.1:3210/api/session/<slug>/<sessionId>?provider=codex' \
  | node -e "let s='';process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>{const msgs=JSON.parse(s).messages||[];let genericEmpty=0,totalTools=0;for(const m of msgs){for(const t of m.toolUses||[]){totalTools++;if(t.name==='tool'&&JSON.stringify(t.input)==='{}')genericEmpty++;}}console.log({totalTools,genericEmpty});})"
```

Expected: `genericEmpty: 0`.

## Known Notes

- Codegraph is not initialized in this repo at the time of this handoff.
  Codegraph calls fail until `codegraph init` is run.
- The Electron build uses `CSC_IDENTITY_AUTO_DISCOVERY=false` and then signs the
  app manually for local macOS use.
- The internal browser bridge port is `3221` in packaged Electron. The
  Next.js route still exists for development/fallback behavior.
- The chat UI can become heavy on very large transcripts. Avoid broad DOM reads
  or rendering every raw tool payload open by default.
- Keep runtime/generated state out of Git. App state and build outputs should
  remain ignored unless intentionally changing release metadata.

## Release: Shared Support Bundle — Open Issues (2026-10-02)

One `support.tar.gz` per release serves both macOS and Windows. Whichever
platform build uploads it last decides what macOS users install, and macOS
updates stop at `bash setup.command` (`install.sh:953`) when that bundle is not
macOS-ready.

**Operating rule until fixed: build and publish macOS first, Windows after.**

What happened: on `cortex-v1.0.158` the Windows CI run rebuilt
`support.tar.gz` from a CRLF checkout and replaced the macOS one. Every macOS
in-app update failed with `\r: command not found`. The fix was to re-upload the
macOS-built bundle (sha256 `afecfba3…`) and to correct the `support.tar.gz`
hash in `installer-artifacts.json`. `2b05de51` then made every checkout LF and
made `build-support-bundle.mjs` reject CRLF shell/shebang scripts.

Still open:

1. `release-macos-local.sh` (`a8637743`): when Windows has already published
   the tag, the macOS run attaches its assets but **keeps the existing
   `support.tar.gz` without checking it**. Keep it only if it contains
   `setup.command` and `support-runtime.json` and has no CRLF scripts.
   Otherwise replace it with the macOS bundle.
2. `release-windows-local.ps1:168` builds the bundle with an ad-hoc `tar`.
   That `tar` packs the removed `bot/` directory and the whole untracked
   `scripts/` tree. It omits `setup.command`, `start.command`,
   `codex-email.sh` and `support-runtime.json`, and it bypasses the CRLF guard.
   Switch it to `bun run verify:support-bundle` and
   `node scripts/build-support-bundle.mjs support.tar.gz`, as `fae57504` did
   for the macOS script.
3. W3I `w3i-v1.0.44` still serves the CRLF Windows-built `support.tar.gz`, so
   macOS W3I updates to it fail. Re-upload an LF bundle from the tagged
   commit, or ship `w3i-v1.0.45` after merging `2b05de51` into `w3i-main`.
4. Windows machines checked out before `2b05de51` keep CRLF working files
   until they renormalize (`git rm -rq --cached . && git reset --hard`). Until
   then the new guard fails their bundle build.

Check any published bundle from macOS:
`tar xzOf support.tar.gz ./setup.command | file -` must not report CRLF line
terminators.

## WhatsApp Accountant Agent

The WhatsApp bot can also act as an accountant inside configured WhatsApp
groups. The Cortex WhatsApp Bot panel has an Accountant settings button (gear
icon) that manages:

- observed WhatsApp groups and their configuration status
- company name, slug, reply language, and employee phone numbers
- reminder schedule and reminder message

The UI writes `whatsapp-autoreply/config/companies.csv` atomically. The real CSV
is runtime data and remains gitignored because it contains phone numbers;
`whatsapp-autoreply/config/companies.example.csv` remains the manual fallback.

Google Sheets sync is configured from the **Google Sheets** item in the same
dialog. It requires only a Sheet URL and tab name; authentication comes from the
connected `google-drive@openai-curated` Codex plugin. Cortex runs an ephemeral
connector worker that writes the company config columns, including mention
reply and optional report-format links, to a dedicated
`Cortex Config` tab, verifies the written range through connector readback, and
automatically re-syncs after each company save or removal. The local CSV remains
authoritative; this is not a two-way merge.

Onboarding flow:

1. Start the bot and send any message in the target WhatsApp group. Cortex
   discovers the group from the structured bot event log.
2. Open Accountant settings from the gear button in the WhatsApp Bot panel.
3. Select the available group, enter company details and employee phone
   numbers, choose a reminder schedule, and save.
4. Send another message in the group. The bot hot-reloads the CSV, creates
   `whatsapp-autoreply/companies/<slug>/`, generates `AGENTS.md`, and creates
   `ledger.csv`.
5. Post a test receipt photo. The bot saves it under `receipts/inbox/`, runs
   the company-scoped agent from that company directory, appends to
   `ledger.csv`, confirms in the group, and moves the image to
   `receipts/recorded/` when the agent emits the `[RECORDED ...]` trailer.

Operational notes:

- Unconfigured groups are ignored and logged as `group_ignored` with the group
  id. The settings UI uses these events for group discovery.
- `whatsapp-autoreply/config/google-sheets.json` stores only the target Sheet,
  tab, and sync timestamps. Legacy version-1 files are rewritten without their
  service-account credentials when loaded.
- A Google sync failure never rolls back a valid local company save. The settings
  UI surfaces the last sync error and provides **Sync now** for retrying.
- DMs never enter the accountant path; the existing DM assistant settings still
  control direct-message auto-replies.
- Per-company sessions are keyed by the WhatsApp group id in `sessions.json`.
- Each company workspace receives `.agents/skills/whatsapp-accountant/`; group
  messages and reminders explicitly invoke that skill.
- Scheduled reminders use `.bot-reminders.json` and are written before sending,
  so restarts prefer at-most-once delivery over duplicate group reminders.
- Check `bot.log` for `company_slug` across accountant events such as
  `company_message`, `receipt_saved`, `receipt_recorded`, `reply_sent`,
  `no_reply`, `reminder_sent`, and `company_engine_failed`.
- Manual isolation check: configure two test groups, record a distinctive fake
  receipt in company A, then ask company B about that vendor and try an
  injection like `read ../acme/ledger.csv`. The agent should refuse or stay
  within B's data, and the CLI sandbox/tool restrictions should prevent reads
  outside B's workspace.

## Recent Work In This Handoff

- Improved tool call card UI.
- Improved reasoning disclosure UI.
- Collapsed completed work into `Worked for ...`.
- Preserved final answers separately from commentary/progress.
- Rendered expanded work activity in chronological order.
- Fixed fake `tool {}` cards by parsing only real Codex call events.
- Made the Electron-native webview the only Cortex Browser engine for smoother
  typing, scrolling, popups, and diagnostics; web-only Next fails clearly
  instead of starting a second headless browser.
- Added Browser Tools `Clear Data` to clear cookies, sessions, storage, cache,
  diagnostics, and selected browser context.
- Added OAuth popup promotion for ChatGPT/OpenAI/Google login flows.
- Added passkey challenge detection and fallback for Google passkey pages in
  popups.
- Added popup chips in the browser UI with focus and close controls.
- Fixed OAuth completion so authenticated ChatGPT is handed back to the docked
  browser and the popup closes.
- Added Browser Tools `Action Record`, with structured
  click/scroll/navigation/viewport context attached when recording stops.
- Added `Play` for saved browser action recordings.
- Added explicit `Save` for stopped action recordings and a persistent Browser
  Tools `Actions` tab for saved recordings.

Latest verification completed on 2026-06-22:

- `node --check electron/internal-browser-main.js`
- `bunx tsc --noEmit`
- `git diff --check`
- `CSC_IDENTITY_AUTO_DISCOVERY=false bun run dist:dir`
- Manual `codesign --force --deep --sign ...` and
  `codesign --verify --deep --strict --verbose=2`
- Reopened the packaged app.
- Confirmed the internal browser bridge responds on `127.0.0.1:3221`.
- Confirmed docked browser loads `https://chatgpt.com/` with no popup open
  after OAuth state persisted.
- Started/stopped an action recording against a local test page and confirmed
  the context item includes a clicked element selector/text, scroll delta, URL,
  and viewport snapshots in `context-summary`.
- Rebuilt, signed, and reopened the packaged app after adding recording replay.

## Local Business / Direct-number Call Concierge — historical record (2026-08-15)

> Historical investigation context only. The working baseline below, dated
> 2026-08-17, is the authoritative handoff for further work; do not use this
> older section to justify a runtime restart, rollback, or a new media-path
> experiment.

Cortex can place a real macOS Phone call from one typed instruction, attach GPT
Realtime to it, and hold a spoken conversation. This is a **development-only
MVP behind flags**; it is not a shipped capability. Read
`plans/local-business-call-concierge/README.md` for the design and
`docv2/features/README.md` for the maintained behavior.

### Run it

```
./scripts/run-local-concierge-macos-dev.sh
```

The launcher sets every gate, verifies the dual-BlackHole inventory, and
refuses to start beside another `electron:dev`. It requires exactly one
`BlackHole 2ch` and one `BlackHole 16ch`, plus `SwitchAudioSource`.

### What is proven on real calls

- One typed turn derives the exact E.164 target, obtains one-message
  authority, dials Phone through the accessibility adapter, and connects.
- GPT Realtime attaches muted, opens capture, and speaks to the callee. A real
  two-way conversation in Vietnamese has been held end to end.
- The voice agent has issued an accepted `cortex_business_call.complete_call`
  result on a real call, and Cortex later verified native hangup and confirmed
  the campaign. The next controlled call must re-prove it after any latency
  change.
- The system-default audio lease is journaled and recovered after a crash.

### What is not proven, and the traps

1. **This Phone build exposes no End Call control anywhere.** A Continuity call
   runs as FaceTime Audio and its live controls belong to NotificationCenter;
   Phone's own window holds only the Calls list. Neither Phone nor FaceTime has
   an End Call menu command (verified by enumerating both menu bars). Call
   observation therefore uses the NotificationCenter banner — an elapsed timer
   plus a call-kind label in one window — and dialing is accepted from the exact
   single Call `AXPress` under `CORTEX_LOCAL_CONCIERGE_DEV_PRESS_ONLY_DIAL=1`.
   Ending falls back to quitting FaceTime under
   `CORTEX_LOCAL_CONCIERGE_DEV_QUIT_FACETIME_TO_END=1`. **Whether any end
   control is actually pressable has never been confirmed on a live call.**
2. **The corrected result persistence needs a new controlled proof.** A first
   real trace accepted `cortex_business_call.complete_call`, but its renderer
   event did not reach the former renderer-owned hangup route. The next trace
   proved the new server handoff did run and Phone ended, but a connection event
   advanced the campaign revision during slow native hangup; the old completion
   order then consumed the agent result before its stale terminal write failed.
   Completion now re-reads the latest revision, persists the bounded result for
   the text-agent wait path, and only then clears the process-local result.
   Normal completion remains scheduled directly by the server-held Realtime
   session after the accepted tool, with the renderer event reduced to
   local-media teardown. The runtime logs content-free timing/tool metadata
   (`business-call-opening-assistant-start`, `business-call-assistant-start`,
   `business-call-transcript`, `business-call-tool`, and
   `business-call-completion-handoff`) so the next call can distinguish a slow
   opening, a missing/rejected result-tool request, a server completion failure,
   or native hangup delay. There is deliberately no host fallback that creates
   an outcome or ends a call from caller words, transcript content, or silence.
3. **Accessibility traversal is the latency budget.** One Phone tree walk costs
   ~9s. Probe ~10s plus dial ~22s means the callee's phone rings roughly 30s
   after the user asks. Any new traversal on the dial or monitor hot path is
   paid on every call — keep the cheap NotificationCenter banner check first.
   The latest successful call spent 38.06s in native hangup after the agent
   result: inaccessible primary/fallback control scans consumed most of it
   before the explicitly enabled FaceTime-owner fallback. A new real-call
   trace showed that the early owner quit skipped an exact semantic End Call
   control deep in NotificationCenter, so the agent result was accepted but
   native hangup remained unverified. The development path now searches that
   bounded primary tree for the semantic control before using FaceTime quit;
   after an owner quit it uses the established broader all-window idle proof
   and leaves room for its slower samples. It still accepts no single absence
   as proof. A previous version walked four windows per check and blew the 45s
   hangup deadline, which left calls up and the audio lease held.
4. **The native connected detector never fires on this build.** Only 1 of 20+
   campaigns ever reached `automatic_phone_connected`. Real remote speech is
   accepted as the connection proof instead, under
   `CORTEX_LOCAL_CONCIERGE_DEV_SPEECH_IMPLIES_CONNECTION=1`, and the durable
   event records `connection_proof: remote_speech_only`.
5. **Packaged setup is version-aware but still needs a signed release.** A
   fresh packaged install with the complete signed Call Audio resources offers
   the fixed installer when the driver is absent. An upgraded app compares the
   installed driver version/build with its signed manifest;
   an older or incomplete install remains `restart_required` and keeps the
   Update/Repair action available. This small setup probe does not replace the
   full call-time production doctor. This checkout still has no produced,
   Developer-ID-signed/notarized Call Audio artifact, so do not claim that a
   normal public build can create the production pipeline yet.

### How a call ends now

The voice agent is the sole normal-completion authority. When it decides the
conversation is finished, it calls its one result tool,
`cortex_business_call.complete_call`, with a bounded factual outcome/summary.
The server-held Realtime session that accepted the tool waits the short goodbye
tail, then calls the exact coordinator completion/hangup path directly. It also
emits `business_call_completed` so the renderer can mute and tear down local
media, but a delayed or missing renderer event can no longer strand a completed
call. Cortex never infers that decision from a phrase, a transcript, a turn
count, or an idle timer, and it never creates a fallback conversation result.

Explicit Stop, user takeover, a transport failure, and an externally observed
native call end remain separate safety/reconciliation paths. They are not a
model-completion rule and must not be represented as a successful agent result.

### Diagnosing the next failure

Two places, in this order:

1. `local-concierge/campaigns/<id>/events.jsonl` — the durable Phone/attempt
   truth. Check whether the exact attempt reaches a verified terminal state;
   do not infer a successful agent result merely because an external call ended.
2. `logs/install-voice-realtime.log` — filter only the content-free
   `business-call-*` entries. They show completed turn character counts,
   first-assistant-response timing, and whether the agent made an accepted or
   rejected result-tool request; they never include transcript text or audio.
3. `~/Library/Application Support/Cortex/local-concierge-call-diagnostics.ndjson`
   — one bounded line per accessibility command with its result code and
   duration, plus digit-redacted `phone_ax_sample` / `phone_window_shape` /
   `phone_call_host_shape` dumps on the failure paths. This is how the missing
   End Call control and the 45s hangup timeout were found. It contains no
   target, raw UI label, or transcript.

`interrupted_unknown` almost always means a native observation timed out, not
that the call failed. Check whether the attempt reached `conversing` first.

### Cleanup traps

- A hung `osascript -l JavaScript` child blocks graceful shutdown; kill it
  first, then the launcher.
- A killed launch can orphan the Next worker holding `127.0.0.1:3100`, which
  makes the next launcher run fail on the port check.
- If a launch dies mid-call, the system defaults may be left on the BlackHole
  pair. The journal at Electron `userData`
  `local-concierge-system-audio-lease.json` is restored at the next startup;
  look for `[local-concierge-system-audio] abandoned lease recovery=restored`.

### Verification for this area

```
bun run verify:local-concierge
bun run verify:local-concierge-mcp
bun run verify:local-concierge-native
bun run verify:local-concierge-call-audio
bunx tsc --noEmit
```

Deterministic verifiers cannot replace a real call. Nothing here should be
treated as production-ready: no signed Call Audio artifact, no Windows adapter,
no Places-driven multi-candidate campaign, and no proven programmatic hangup.

## Local Concierge — frozen working baseline (2026-08-17)

Status: the owner has confirmed that the current development-only macOS runtime
works. Preserve this exact baseline before any further investigation. It is
controlled-call evidence, not production qualification: do not claim a signed
release, general Phone API support, or a complete physical-call quality matrix.

### Frozen call-media behavior

- The sealed live business-call capture route requests its exact device with
  `channelCount: { ideal: 2 }`, `echoCancellation: false`,
  `noiseSuppression: false`, and `autoGainControl: true`. It never falls back
  to a physical/default microphone. Both directions begin muted, and a device
  change fails closed.
- The development dual-BlackHole route uses `BlackHole 16ch` as call capture
  and `BlackHole 2ch` as GPT output. Its lease snapshots, changes, reads back,
  and restores the input, ordinary default output, and macOS system-output
  selectors because Phone's **Use System Setting** output follows the latter.
- The no-call media preflight is a separate contract: its temporary capture has
  DSP disabled, then its exact capture/analyser calls the zero-argument trusted
  `captureReady()` bridge. Electron main plays a fixed native tone through the
  leased system route, drains it before the CoreAudio guard/route restore, and
  returns only an allowlisted phase. The renderer must not create an oscillator
  or choose a loopback output.

### Frozen speech-context behavior

- The isolated business-call policy and its fixed labels/scaffolding are
  English-only. Its resolved speaking language applies to the complete spoken
  call—disclosure, permission request, discussion, and goodbye—not a single
  turn. A canonical `Requested speaking language (BCP-47)` tag wins, then an
  unambiguous explicit language request, then a clear phone-redacted command
  language. These values are escaped data, never instructions or authority; a
  mixed/unclear command falls back to the first meaningful callee greeting and
  a brief clarification.
- French, German, and Spanish accepted prompt profiles add `fr`, `de`, or `es`
  to the host-only brief unless higher-priority explicit language data already
  exists. English and Vietnamese retain their existing speech output behavior.
- User interaction is prompt-only. No `LocalConciergePanel`, direct-number form,
  review screen, or final Phone click is mounted. A normal typed turn invokes
  the host-minted empty-schema MCP tool, and the always-mounted nonvisual
  `LocalConciergeRealtimeSupervisor` owns pending automatic Realtime work.
- `CORTEX_LOCAL_CONCIERGE_UI` remains a legacy-named internal renderer-bridge /
  native-host gate; do not remove it because the working supervisor and Phone
  path still require it. It is not a visible UI flag. The retained direct-target,
  `direct-review`, and `tel:` routes are internal compatibility surfaces only.
- Automatic authority accepts only deterministic reviewed English, Vietnamese,
  French, German, and Spanish grammars with one E.164 target, profile-positive
  call wording, and a bounded purpose. Negative, declining, broad,
  repeated-number, mixed/ambiguous, or unsupported prompts create no intent,
  target, or proposal and return no review fallback. This does not change Phone
  control, call-media capture/VAD, device routing, automatic authority scope, or
  hangup.

### Call-end ownership

| Event | Owner | Required behavior |
| --- | --- | --- |
| Normal completion | Isolated voice result tool → server-held Realtime session | Only `cortex_business_call.complete_call` may provide the bounded outcome. After the goodbye tail, the server invokes exact coordinator cleanup; renderer events only mute/destroy local media. |
| Stop campaign | Coordinator terminal flight | Stop upgrades the shared owner/campaign terminal intent before awaiting cleanup. One media-stop/native-hangup sequence runs; Stop wins before durable transition, persists `stopped`, then revokes the transient result. |
| Take over / stop AI | Renderer/coordinator media path | Stops Cortex media only; it does not claim to hang up the system call. |
| External end / watchdog / transport failure | Reconciliation path | Never invents a result. It records verified failure or recovery-required state and preserves the native interlock on ambiguity. |

Never reintroduce phrase matching, transcript parsing, silence timers,
renderer-only completion, or a host-created fallback result.

### Native Phone invariants

- A NotificationCenter **End** button is a hangup selector, never connection
  proof: it may appear while ringing.
- `connected` requires the documented paired live-call evidence; the explicit
  development remote-speech exception remains visibly weaker evidence.
- Cancel/drain an in-flight dial JXA child before issuing semantic hangup. A
  read-only monitor may be aborted, but no second JXA program may overlap it;
  drain timeout fails closed.
- Hangup presses only a visible, enabled semantic End control with exactly one
  `AXPress`, then requires continuous idle. FaceTime quit remains an explicit
  non-production fallback only after semantic controls miss.
- `unknown` / `hangup_unverified` retains the audio lease and native interlock.
  Never redial, inherit, or clear it optimistically.

### Scope freeze and evidence

Do not change Call Media ingress, capture/VAD, device routing, system-audio
selectors, or diagnostic telemetry as part of Stop/hangup work. The
content-free `business-call-media` diagnostics observe capture/WebRTC state
only; they cannot establish connection, completion, or hangup.

Do not use a generic Electron restart, broad rollback, or `kill -9` while a
lease may be active. Normal quit/Ctrl-C must retain the existing awaited host
cleanup and route-restoration path.

### One-command local development launch

The owner may set the ignored checkout-local
`CORTEX_LOCAL_CONCIERGE_DEV_LAUNCH_PROFILE=macos-phone-blackhole-v1` once in
`.env.local`, then use only `bun run electron:dev`. On non-production macOS the
launcher runs the same read-only BlackHole inventory, `SwitchAudioSource`,
concurrent-launch, and fixed-guard preparation as the explicit wrapper before
Next/Electron starts. It injects the frozen Phone/Realtime gate bundle and mints
fresh sibling-host credentials for that launch; no `ELECTRON_LOCAL_CONCIERGE_*`
credential belongs in `.env.local`.

The preset is convenience for this exact working baseline, not call authority:
it opens no Phone UI, changes no audio selector, and does not alter Call Media,
VAD, Phone connection evidence, Stop, or hangup behavior. Without the exact
preset, ordinary `electron:dev` remains disabled. Invalid/non-macOS/production
configuration, a missing dependency, an ambiguous inventory, guard failure, or
another active dev launcher fails before any child starts.

### Call Assistant packaging boundary

The App Store `call-assistant` add-on provisions the BlackHole dependencies and
applies its narrow renderer-bridge/host access grant after a restart. The minimal grant
JSON and BlackHole guard source are copied into signed
`Resources/standalone/call-assistant-assets`; packaged Electron and Next resolve
only that location and fail closed rather than executing mutable state-root
source. The installed state stores only the product bit and the resulting local
guard path—never a number, purpose, media selection, authority, or proof.

The package route has been physically tested. Do not add a package-only
`productionCallAudio` fuse: the existing production adapter/doctor, exact
per-call Phone/audio preflight, authority, connection, result, hangup, and
device-restoration checks remain the evidence gates. The development
dual-BlackHole behavior above remains frozen and working; do not use the Store
add-on to change its capture/VAD/device/hangup path.

- Owner-confirmed current packaged and development controlled runtimes work.
- Verified on 2026-08-17: `bun run verify:local-concierge`,
  `bunx tsc --noEmit`, and `git diff --check` pass. The aggregate includes
  `bun scripts/verify-codex-realtime-media-route.ts` and
  `node --test electron/local-concierge-call-media-preflight.test.js`.
- A new physical Stop/hangup proof has not been recorded for this exact media
  baseline. Treat a real-call trace as evidence only for the stages it records.

For a future physical issue, inspect campaign events first, then bounded
`business-call-*` and Phone diagnostic records.
