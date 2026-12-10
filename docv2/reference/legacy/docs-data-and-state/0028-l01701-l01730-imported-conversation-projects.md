### Imported conversation projects

“Continue in CLI” writes a durable, user-owned project outside the normal
Cortex state root. The default parent is
`~/Documents/Cortex/Imported Conversations`. With no explicit folder, Cortex
creates a title-derived child project there. A folder chosen in the UI is instead
the exact project cwd: its name is preserved, existing files and prior sessions
are retained, and each imported archive is added under the collision-free
`.cortex/conversation-imports/<title>-<conversation-id>/` namespace. An archive
is assembled in a hidden temporary sibling and atomically renamed only after
verification.

| Path inside the standalone project or namespaced archive root | Contents |
|---|---|
| `conversation.json` | Versioned `cortex.conversation-project` archive with message graph, active branch, assets, metadata, and completeness. |
| `source/raw.json` | Provider response after recursive sensitive-key/query redaction. |
| `assets/` | Downloaded referenced files with hashes and bounded sizes. |
| `CONTEXT.md` | Human/agent-readable conversation context. |
| `AGENTS.md` | Instructions for an agent continuing work from the archive. |
| `.cortex/import-report.json` | Counts, warnings, completeness, failures, and source metadata. |

Per-asset and total-download defaults are 250 MiB and 1 GiB, with two concurrent
downloads. Failed assets produce a partial import report instead of silently
claiming completeness. Existing non-empty project targets are accepted without
overwriting their contents; filesystem roots, files, and symlinked target/import
directories are rejected. Running import progress, minimized activity pills,
and ready/error notifications are
ephemeral renderer/server-process state only; they are not written into the
imported project.

