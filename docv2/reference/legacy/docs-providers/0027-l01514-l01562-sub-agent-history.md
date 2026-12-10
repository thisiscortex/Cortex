### Sub-agent history

Codex `multi_agent_v2` writes each child as a separate rollout with
`thread_source: "subagent"`, `parent_thread_id`, and `agent_path`. Codex local
turns enable that app-server feature without changing the user's Codex CLI
configuration. Cortex hides child rollouts from the main session catalog and
resolves a child only after
its parent ID matches the opened session. `SubAgentActivity` supplies the
session registry; collaboration function calls and `agent_message` mailbox
envelopes are coordination events, not separate parent transcript cards. The
header control opens a popover with exactly one compact row per child and
updates status in place without reserving a permanent registry block. If the
provider persists no parent `phase=final_answer`, Cortex may use only a child
result explicitly delivered into the parent transcript; a drawer-only preview
is never attributed to the parent, and an aborted parent renders an interrupted
notice. A persisted parent answer suppresses every fallback. Child history starts at `NEW_TASK` by default, with an inherited
context toggle. A parent `turn_aborted` marks still-running children as
interrupted in the read-only tree.

Claude stores children under the parent session's `subagents/` directory,
with `agent-<id>.jsonl` and optional `.meta.json`. The parent `Agent` tool
and `<task-notification>` records supply task and background completion state;
a foreground Agent's matched `tool_result` closes it instead. Task
notifications render as coordination events rather than user instructions.
The read-only drawer opens the child JSONL; no Cortex state copies are written.
Its shared Markdown renderer uses the child transcript's `activeTurn` (falling
back to the registry status only when absent) for live syntax repair. Search
results stay static. This is a display flag and never grants Stop/send control.

Codex child authorization shares a process-global, revision-keyed cache of at
most 512 header facts (slug, parent ID and agent path); it retains no raw
transcript text. Compressed headers decode only a bounded prefix with source,
decoded-byte and timeout limits, while malformed/oversized input fails closed.
The derived Codex child registry is separately limited to 64 revisions and is
reparsed only after its source revision changes. Renderer child-page and
registry caches are bounded and stale-while-revalidate: an unchanged reopen
keeps exact message identities, search is debounced, nested discovery is off the
first-paint path, and a hidden ancestor drawer stops polling. Chat Lock
seal/reseal and session/project deletion clear both server and renderer child
caches; aborted in-flight reads cannot repopulate them.

During live turns, Codex app-server `subAgentActivity` and
`collabAgentToolCall` notifications refresh the compact child registry. Claude
`Agent` tool calls and child `stream_event`s update that same one-row-per-child view;
child deltas with `parent_tool_use_id` are kept out of the parent's text/tool
stream. Provider task notifications update child status on history read;
generic background tasks are not labelled as sub-agents.
The parent session continues to own Stop and steering.

