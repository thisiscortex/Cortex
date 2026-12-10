## CLI-Anything harness projection

CLI-Anything does not add an `EngineKind` or conversation source. The server
prepends one Cortex-owned shim directory to its PATH during Node startup; every
subsequent local-provider child inherits the same reviewed entrypoint names.
Installed harness guides join the existing `cortex_context` on-demand guide
registry, so Claude, Codex, Meta, Local, Antigravity, Grok and Kimi use their
current system/rules/MCP path without provider-home skill installation. Web
sources and Cowork receive neither local executable nor guide projection.

Harness commands still run through each provider's ordinary shell/tool channel.
Default/Plan/Approve all/Full semantics, workspace sandboxing, approvals, Stop
and transcript rendering are unchanged; installing a harness never grants its
runtime commands approval. Cortex MCP exposes catalog/status reads only, and a
model cannot supply an installer command, URL, version, path or environment.

The turn-scoped `cortex` host MCP also exposes `folder_list`, `folder_create`,
`folder_rename`, `folder_remove`, and `session_move` for the seven local engines.
They share the main desktop sidebar's display store and do not change provider
cwd, transcripts or resume identity. `session_draft_open` accepts an exact folder
ID (instead of cwd) to seed a blank draft and retain its sidebar group when its
first turn is created. No provider work starts until the user sends a message.
The same MCP edits folder colors and categories (`project_tag_list`, `project_appearance_set`, `project_tag_create`, `project_tag_update`, `project_tag_delete`) through the shared project-tags store.
See the Core Cortex MCP contract in `INTERFACES.md` for receipts and failures.
The same MCP's `session_rename` accepts name-only current-chat requests. Those
are queued server-side (`lib/session-rename-queue.ts`) and applied by the
turn's own session POST route after the turn unregisters, whether or not a
Cortex window still reads the stream; an attached window only shows the title
early. Exact other-session requests keep their provider/slug/session identity
and immediate inactive-target policy.
For Cortex-owned local turns, both session POST routes start supplementary Git
capture only after provider execution is accepted. They finalize once at the
request boundary, after all `/goal` continuations and before lease/broker cleanup.
Stop and provider errors retain partial filesystem changes; a renderer disconnect
does not finish a provider turn. New-session captures use a draft identity and
adopt the provider's canonical session ID. Capture failure never blocks the turn.
Remote-control acknowledgements and external writers are not treated as local
provider completion.

