### Context window and model capacity limits

Two provider failures are recoverable and stay inside the chat: the transcript
remains and a notice appears under it (`components/turn-limit/`) instead of the
error card.

- **Context window** (`context_window_exceeded`): **Compact and retry** runs the
  manual compaction, then resends the message (a turn that had already streamed
  text or run tools gets a "continue" prompt instead). **New chat** starts over
  in the same folder. A failed compaction keeps both buttons and shows why.
- **Model busy** (`model_overloaded`): **Try again**; picking another model in
  the composer first applies to the retry.

This is not the usage-limit flow, and compaction itself stays provider-native:
Codex and Claude compact automatically, Cortex only adds the manual run.

