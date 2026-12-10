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
