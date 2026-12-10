### Remote Control (ChatGPT app)

With Codex Remote Control on, the Codex CLI's app-server daemon serves the
user's `~/.codex` threads to paired ChatGPT apps. A thread the daemon has loaded
holds its rollout writer, so `runAppServerTurn`, compaction, goal and rename
operations on it connect to the daemon socket instead of spawning
(`daemonClientForThread`); Stop becomes `turn/interrupt`, and
`serverRequest/resolved` withdraws an approval another client answered (the
engine's `onApproval` receives an abort `signal`). Per-spawn MCP servers do not
apply on that path. The daemon's error wording `thread … already has an active
writer` (without the older `thread-store conflict:` prefix) also maps to
`codex_thread_writer_conflict`. See `FEATURES.md` (Codex Remote Control).

