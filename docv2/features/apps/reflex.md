# Cortex Reflex

Reflex registers enabled provider/session targets and processes external stimuli
through real local agent turns. Workspace schedules run only while Cortex is
open and use provider quota. Unattended runs deny new approvals unless the user
explicitly configured the supported full-access path.

Calls and messages are only event sources: a Reflex connected to an event is
woken, and no caller or sender can list, pick or instruct a Reflex. The
WhatsApp bot and Call Assistant report events to `/api/reflex-workspace/trigger`
(POST, `event` only) with the token in
`~/.cortex-ai-sessions/reflex-trigger.json` (mode 0600). Every call and message is treated the same:
there is no list of trusted numbers.

Owners: `lib/reflex-workspace/`, subscriber/manager modules, Reflex API/UI,
scheduler/automation integration and external worker runtime.

Registration/test state must be read back by event/operation id. A webhook
example or enabled toggle is not delivery proof.

Verify: Reflex/provider/sidecar/scheduler tests and a real test event through a
disposable session.

Hosted `/api/resume-subscribe` receives two actions. `track` records signed-in
Claude, Codex and Grok accounts on app open, whether or not Reflex is on, and
grants nothing (Grok's email comes from `$GROK_HOME/auth.json`; Kimi,
Antigravity and Muse expose no local account email and are not tracked). `add` puts an email + provider on the webhook allowlist and is sent
only for providers the user has turned Reflex on for. Each
shop/action/provider/email is sent at most once per server process after it
succeeds; a failed send is retried by the next caller (`registerEmail` in
`lib/subscriber-manager.ts`).

## Event sources

A workspace can also be woken by an event. The Settings session sets it up with
`cortex_reflex_event_set` (approval card), like a schedule; there is no separate
control. Events: `whatsapp-call` (CallBot), `whatsapp-message` and
`whatsapp-group` (auto-reply bot; groups need the accountant and a company) and
`phone-call` (Call Assistant on macOS). `lib/reflex-workspace/events.ts` wakes
the Stimulus session with the sender number; name and text are added only when
the tool was approved with `includeDetails`, because they come from strangers. One run per sender
per minute and 30 per workspace per hour; a session that is busy drops the event.
