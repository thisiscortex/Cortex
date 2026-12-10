## Web conversation archive/CLI handoff

`lib/conversation-project.ts` and `lib/web-conversation-project.ts` convert any
supported UI conversation source into a versioned
`cortex.conversation-project` directory. Claude.ai and ChatGPT retain the full
message graph and active-branch identifiers, normalize text/thinking/provider-
specific blocks, download referenced assets, hash successful files, record
failed assets, sanitize the raw provider response, and generate `CONTEXT.md`
plus a project-local `AGENTS.md`.

Gemini and Grok.com imports are intentionally degraded and desktop-only. They
archive the minimized Electron bridge payload, reconstruct a linear message
list, preserve provider warnings, and mark `rawConversation` and `messageGraph`
as `partial` plus `assets` as `unavailable` in `archive.completeness`. The
generated context and bootstrap prompt explicitly say that the archive is a
text-only excerpt so the continuation agent cannot mistake it for the provider's
full state. The import path emits phase-by-phase progress (fetch, prepare,
asset materialization, write, verify, finalize) to the renderer, but that
status is ephemeral UI/server-process state rather than part of the archived
project format.

The handoff is deliberately provider-neutral: after import the user can start a
Claude, Codex, Antigravity, Grok, or Kimi draft in the new cwd. The generated bootstrap
prompt tells that provider to inspect the archive; the original remote
conversation does not become a resumable local provider session and retains no
live synchronization with the imported project.

