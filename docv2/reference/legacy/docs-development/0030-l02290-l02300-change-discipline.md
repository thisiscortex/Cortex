## Change discipline

- Keep API routes thin; put reusable domain work in `lib/`.
- Preserve the provider-neutral engine/event contract. Provider quirks belong in their adapter or runner.
- Validate paths, URLs, IPC arguments, and native-browser commands at trust boundaries.
- Use atomic writes and tolerant readers for user-owned JSON/Markdown state.
- Never log or commit cookies, tokens, credentials, wallet secrets, or complete sensitive transcripts.
- Avoid unrelated cleanup in `SessionsApp.tsx`, `globals.css`, or `internal-browser-main.js`; all three are large integration surfaces.
- Treat Electron preload additions as security-sensitive public APIs.
- Preserve unrelated dirty-worktree changes.

