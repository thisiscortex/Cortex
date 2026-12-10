# Provider context verification

The authoritative current matrix is
[`../providers/context-matrix.md`](../providers/context-matrix.md); the open
work is [`../providers/context-plan.md`](../providers/context-plan.md).

## Fixture matrix

For each backend and both new/resumed turns assert:

- exact visible user text;
- exact stable-guidance delivery channel and current value;
- hidden context trust role and stripping;
- MCP server names, exact enabled tool names and surface/product/turn
  predicates;
- Brain/response-style/Ponytail change on resume;
- Stop before/after context delivery;
- no secret/capability values in capture output.

Backends: Claude, Codex, Meta API, Muse subscription, Local, Antigravity, Grok
CLI, Grok ACP and Kimi.

## Live matrix

Use one disposable workspace per backend. On a new turn, invoke one bundled
guide and one available live capability. Change a stable setting, resume, and
prove the new guidance is followed. Inspect provider-native retained state and
Cortex visible readback. Stop one turn and confirm process/MCP cleanup.

Meta API and Muse require separate runs. Grok CLI proof does not qualify ACP.
Kimi must prove resumed current guidance. Muse must prove either a callable
guide reader or backend-specific guidance that does not advertise it.

## Failure rule

If guidance names a tool/reader absent from the callable inventory, fail before
claiming parity. If a provider cannot expose a higher-priority instruction
channel, document the user-role delivery and test prompt-injection resistance;
do not call it equivalent silently.
