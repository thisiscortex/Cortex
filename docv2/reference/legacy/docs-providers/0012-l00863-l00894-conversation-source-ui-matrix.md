## Conversation source UI matrix

This matrix describes the conversation origins visible in the workspace, not
just the six `Engine` implementations.

| Source | Read | Send/continue | Attachments | Local cwd/tools/Git | Continue in CLI |
|---|---|---|---|---|---|
| Claude local | Yes | Yes | Local paths/uploads | Yes | Already local |
| Codex local | Yes | Yes | Local paths/uploads | Yes | Already local |
| Local LLM | Yes | Yes | Local paths/uploads | Yes, with provider limitations | Already local |
| Antigravity | Yes | Writable `agy` sessions only; imported IDE history is read-only | Local paths/uploads on writable sessions | Yes, with provider limitations | Already local/import target |
| Grok | Yes | Yes | Local paths/uploads | Yes, with provider limitations | Already local/import target |
| Kimi | Yes | Yes | Local paths/uploads | Yes, with provider limitations | Already local/import target |
| Claude.ai | Yes | Yes | Remote upload/file proxy | No | Yes; archive then choose any supported CLI provider |
| ChatGPT/Codex web | Yes | Yes | Remote upload/file proxy | No | Yes; archive then choose any supported CLI provider |
| Gemini | Yes, current 100-chat window | Existing-thread text only | No | No | Yes; desktop-only text-only excerpt via the Electron bridge |
| Grok.com | Yes, current 100-chat window | Existing-thread text only | No | No | Yes; desktop-only text-only excerpt via the Electron bridge |
| Cowork | Yes | No | Read from audit only | No | No |

Provider selector state and source-tab state are separate. A feature that is
eligible for “Claude” local sessions is not automatically eligible for the
Claude.ai source, and a web import target does not make the original web thread
an `Engine` session.
This matrix should stay aligned with `lib/ui-conversation-sources.ts`, which
forces every UI conversation source to declare its Continue-in-CLI support.

All cwd-backed local CLI composers share the same `@relative/path` file/folder
mention autocomplete. Cortex lists names only and inserts the accepted mention
into the ordinary user text; the selected provider CLI remains responsible for
resolving and reading that path under its own permissions. Web-conversation and
Cowork composers do not receive this local-project index.

