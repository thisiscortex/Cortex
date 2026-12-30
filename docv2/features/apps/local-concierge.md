# Local Concierge

Local Business/Direct-number Call Concierge is a disabled-by-default,
owner-bound calling foundation. It separates candidate discovery, staged target,
campaign state, call authority, changed-terms decision, native media and final
result. An MCP capability is transport, never call/commit authority.

Direct calls require a single user message with an explicit call request,
one contiguous E.164 number and a supported purpose such as what to ask or
confirm. Vietnamese supports `Call` or `Gọi` followed by the number and
`và hỏi` plus the question. A number alone or a timing word like “now” is insufficient. The
host consumes the instruction once and never borrows a previous turn’s consent.

Owners: `lib/local-concierge/`, matching APIs/components, provider runner MCP
wiring, `electron/local-concierge-*`, native macOS/Windows call-audio helpers
and `scripts/local-concierge-mcp/`.

Flags, fake adapters, staged numbers, BlackHole profiles, unsigned packages or
matching receipts do not prove a physical production call.

Verify: local-concierge core/MCP/native/call-audio suites, typecheck and separate
signed-artifact plus physical macOS/Windows call evidence.

## Call Assistant setup screen

`components/local-concierge/settings/` renders one setup checklist on macOS and
Windows in the Call Assistant app window (`electron/call-assistant-window.js`,
route `/call-assistant`), opened by the App Store card's Open button and the
sidebar control, not from app Settings: `CallAssistantSettings` (view), `CallAssistantStep` (row) and
`useCallAssistantSetup` (3-second polling and actions). It reuses the existing
install-status, settings and inbound routes and adds no storage beyond a local
"iPhone calls turned on" confirmation, which Cortex cannot detect itself.

Accessibility is granted through the drag-to-System-Settings flow in
`electron/permission-flow-main.js` (`permissionFlow.ensure('accessibility')`);
`permissionFlow.status()` is a read-only, never-prompting grant query.

Installing Call Assistant now also grants
`CORTEX_LOCAL_CONCIERGE_INBOUND_CALL_ASSISTANT` on macOS, so the experimental
receptionist switch is visible. It stays off until the user turns it on and
accepts the disclosure, in Settings or the sidebar. A build without a live call
audio adapter still refuses to arm.

Saved behaviour text for placed (`call-task.json`) and answered
(`call-intro.json`) calls joins the soul in the speech prompt. `OutboundCallCard`
takes only a number and has a Call button: `POST /api/local-concierge/direct-call/start`
records the click as the user's authority and dials through the same automated path
as a chat message. When call recording is on, the call keeps its audio and the
agent's summary.

## One-message direct call: naming Call Assistant

A chat turn authorises a direct call only when it names Call Assistant, asks to
call, and contains exactly one number (E.164 with ordinary separators, or a
Vietnamese local number in Vietnamese text). No sentence pattern is required:
recognised patterns still pin purpose and language, and any other wording is
passed as the user's command with the number removed. Explicit refusals, how-to
questions and two numbers never dial. Without the name the agent says once what
to add instead of retrying.

## macOS opening on answer

Once the exact native connection is observed, the macOS supervisor releases the
output and requests the fixed opening immediately, as Windows does. It no longer
waits for a finished callee turn: on real calls that edge did not arrive during
the call, leaving both sides silent.

## AI media is prepared during dialing

The macOS adapter reports `dialing` as soon as it holds the audio route, before
the number is entered. The coordinator polls native status while the dial request
is pending and prepares muted AI media at that point, so the greeting can follow
the answer closely. A connection that is only assumed from the development
speech flag (`answerAssumed`) is never greeted until speech or an observed
connection proves it.

## Outgoing call history

The sidebar's call history lists outgoing calls above incoming notes.
`GET /api/local-concierge/outbound/history` (renderer header required) returns
start time, outcome and summary from the campaign store; numbers are not returned.

## Recording outgoing calls

Off by default, switched in the Call Assistant window
(`local-concierge/call-recording.json`). When on, the server adds a recording
notice to the business-call speech prompt and returns `recordCall` from the same
decision; the renderer then records both sides from the moment it requests the
greeting, never while ringing. Audio is stored as
`local-concierge/recordings/<attemptId>.webm` (git-ignored, mode 0600) through
`/api/local-concierge/outbound/recording`, and can be played, revealed or deleted
from the sidebar's call history. Inbound calls are not recorded.

## Noticing the answer on macOS 27

The connected check reads the call banner's status line by its fixed path. On
macOS 27 and later a line without a timer means "not yet", without the slower
banner walk, which is kept for older releases and unknown layouts.

## Outgoing calls while automatic answering is on

The inbound watch is a passive 20-second scan. Any other Phone command stops it
and takes its place, so an armed watch no longer makes the readiness probe fail.

## Call Assistant soul

The Call Assistant window has a free-text "Soul" (up to 2000 characters), saved
in `local-concierge/call-soul.json` through
`/api/local-concierge/outbound/soul`. It sets the assistant's name, tone,
language, how it refers to the user and how it handles cases such as voicemail.
It applies to outgoing and answered calls from the next session. The text is
appended as delimited JSON after the fixed speech policy and cannot make the
agent claim to be human, or remove the recording or transcription notice, or the data and commitment
limits. With nothing saved the prompts are unchanged.

## Introduction on answered calls

An optional self-introduction (up to 600 characters) is saved in
`local-concierge/call-intro.json` through the same route and appended, as
delimited JSON, to the answered-call prompt only.

## AI identity

The agent does not announce that it is an AI (product decision, 2026-12-30). If
the other person asks, it must answer truthfully and never claim to be human.
Recording and transcription notices are unchanged.
