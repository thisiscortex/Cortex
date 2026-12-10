### Prompt suggestions (Claude and Codex)

A predicted next user message for the composer
(`plans/prompt-suggestions/README.md`). Engines fill one slot per session in
`lib/prompt-suggestions.ts` (a process-wide registry; a newer turn replaces and
cancels the previous slot, a read consumes it). The composer asks once per
finished turn through `POST /api/prompt-suggestion`, because a suggestion can
arrive after the turn's `done` closed its stream. `promptSuggestionsEnabled`
(default true) gates both engines and the route.

- **Claude:** `runClaudeTurn` adds `--prompt-suggestions` and
  `CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=1` (not for verifier `binPath`
  launches). The env var enables the feature in print mode and bypasses the
  CLI's `promptSuggestionUnusedStreak` back-off, which Cortex cannot reset. The
  CLI emits `{"type":"prompt_suggestion","suggestion"}` about 1.4 s after
  `result`, only once the conversation has two assistant messages, so a
  one-shot turn's process exits about a second later than without the flag. A
  one-shot turn settles the slot when the CLI exits; a held CLI
  (`CORTEX_CLAUDE_HELD_SESSIONS=1`) delivers it while idle through
  `ClaudeTurnProcess.idleEventListener`, with a 15 s cut-off.
- **Codex:** `thread/prediction/request` is declared but answers "not
  implemented" (checked through 0.171-alpha and `main`). Instead, the Codex chat
  turn (`lib/engines/codex.ts`, not GPT x Codex web) passes
  `runAppServerTurn({ promptSuggestion: true })`; on a completed, non-ephemeral
  turn `startCodexPromptSuggestion` (`lib/engines/codex-prompt-suggestion.ts`)
  sends experimental `thread/sample` (`effort: 'low'`, `disableMcp: true`) on
  the same client without delaying the turn result. A sample runs on an
  ephemeral fork with the thread's context and cache and writes nothing to the
  thread. "Source must be idle" is retried briefly; any other error (older
  Codex `-32601`, non-root thread, 30 s timeout, closed process) yields no
  suggestion. Cancelling the slot (user typed, sent or left) sends
  `thread/sample/cancel` with the sample's request id
  (`AppServerClient.requestWithId`). Meta and Local share the harness but are
  not opted in until verified.

