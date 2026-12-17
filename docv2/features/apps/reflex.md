# Cortex Reflex

Reflex registers enabled provider/session targets and processes external stimuli
through real local agent turns. Workspace schedules run only while Cortex is
open and use provider quota. Unattended runs deny new approvals unless the user
explicitly configured the supported full-access path.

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
