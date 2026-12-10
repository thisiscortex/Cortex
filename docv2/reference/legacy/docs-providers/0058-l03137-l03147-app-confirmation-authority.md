## App confirmation authority

App API 1.5 adds mandatory `approvals.request` desktop confirmation on the same
permission-scoped app host socket. A Cortex app's inner LLM never receives the
desktop listener token, and Full mode/remembered session permissions do not
answer a required app dialog. `ELECTRON_APP_APPROVAL_*` is removed by the shared
provider environment scrubber, and by app installer/service spawns. This adds
no provider union or LLM credential requirement. Fincept native chat/agents use
the existing App API 1.4 AG-UI inference capability; only its new confirmation
contract requires API 1.5.

