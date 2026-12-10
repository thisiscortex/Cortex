# Provider remote control

Codex Remote Control pairs the Codex CLI daemon with the ChatGPT app. Claude
Remote Control runs `claude remote-control` per session or folder. These are
provider-owned remote surfaces layered on local session ownership.

Owners: `lib/codex-remote-control/`, `lib/claude-remote-control/`, matching
APIs/components, provider engine integration and instrumentation cleanup.

Pairing codes are ephemeral and never logged/persisted. Claude consent/trust
questions must be answered by the user, not automation.

Verify: both remote-control verifiers, typecheck and live pairing/Connected
state with the official remote app/site.
