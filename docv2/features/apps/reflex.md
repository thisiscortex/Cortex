# Cortex Reflex

Reflex registers enabled provider/session targets and processes external stimuli
through real local agent turns. Workspace schedules run only while Cortex is
open and use provider quota. Unattended runs deny new approvals unless the user
explicitly configured the supported full-access path.

Another app on the same computer can list and trigger existing workspaces at
`/api/reflex-workspace/trigger` with the token in
`~/.cortex-ai-sessions/reflex-trigger.json` (mode 0600, written when the sidebar
loads the workspaces). Without an instruction the Stimulus session is woken;
with one, the Action session receives it. The provider's Reflex toggle must be on,
and the turn runs with that session's own permission mode.

Trigger permissions have two levels, decided by `lib/reflex-workspace/access.ts`
from the channel and sender: `trusted` (the owner's numbers, several allowed,
CallBot and WhatsApp only, never a phone caller ID) and `public`. They are kept
in `reflex-access.json` and edited under "Trigger permissions" in the sidebar.
A workspace is trusted only unless marked public. A public request never resumes
a workspace session: `lib/reflex-workspace/public-turn.ts` runs a throwaway
`codex exec` with every tool feature off, an empty home holding only a link to
the Codex login, and no app environment. It needs `PUBLIC.md` in the workspace
folder, takes only the typed fields that file declares, returns a reply to say
to the caller, and is limited to 10 per sender and 200 in all per day, two at a
time (counted in memory). It answers only: there is no per-Reflex tool allowlist
yet. On Windows the login link may need privileges, and then it fails closed.
Re-run a canary attack with the real CLI after a Codex upgrade. A request that
names no channel is public.

Channels, all through the gate:

- CallBot sends `callbot` and the inbound WhatsApp caller's number. Once Cortex
  has trusted numbers its answer also decides CallBot's full access; until then,
  or when Cortex is not running, CallBot's `CALL_TRUSTED_NUMBER` applies.
- WhatsApp auto-reply handles `/reflex` in code (`bot/shared/reflex-command.js`),
  so the model never decides. A stranger with nothing public gets ordinary chat.
- Call Assistant is public only. When something is public, the receptionist gets
  one extra tool, `ask_front_desk` (`front-desk.ts`); otherwise it is unchanged.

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
