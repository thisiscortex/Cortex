### Continue a web conversation in a CLI project

Claude.ai, ChatGPT, Gemini, and Grok.com conversations expose **Continue in
CLI**. The user chooses Claude Code, Codex, Antigravity, Grok, or Kimi and
optionally an existing project folder. Cortex accepts the import immediately, shows
phase-by-phase progress plus file counts while it runs, and keeps a
minimized/background activity pill visible if the popover is closed or the user
navigates elsewhere.

Claude.ai and ChatGPT imports archive the complete provider conversation:

1. fetch the complete provider conversation rather than only the rendered
   active-page slice;
2. preserve the message graph and identify the active branch;
3. discover and download referenced assets with per-file/total size limits;
4. redact sensitive keys and signed query parameters from the raw snapshot;
5. write a versioned project containing `conversation.json`, `source/raw.json`,
   `assets/`, `CONTEXT.md`, `AGENTS.md`, and an import report; and
6. open or offer a new local draft using the selected provider and a generated
   bootstrap prompt pointing it at the archive.

Gemini and Grok.com use the desktop-only Electron bridge and archive an honest,
degraded text-only excerpt instead of pretending to have the full provider
state. Those imports preserve the visible chronological message list and the
minimized bridge payload, but mark raw conversation and message-graph fidelity
as partial, mark assets as unavailable, and state those gaps explicitly in
`CONTEXT.md`, the bootstrap prompt, and the import summary.

Without a folder choice, the default destination is
`~/Documents/Cortex/Imported Conversations` and each import becomes a new child
project. When the user chooses a folder, that exact path and name remain the
project cwd: Cortex does not create a title-derived project beneath it. Each
archive is atomically added under `.cortex/conversation-imports/`, so existing
project files and earlier imports remain untouched, and the continuation becomes
a new session alongside sessions already associated with that cwd. Missing or
unavailable fidelity is explicitly reported in `archive.completeness`.
Completion is distinctly surfaced as complete, partial, failed, or unconfirmed,
and the new agent draft shows a non-transcript import summary above its empty
transcript so the user can review the bootstrap prompt before pressing **Send**.
Importing never starts the first agent turn automatically.

