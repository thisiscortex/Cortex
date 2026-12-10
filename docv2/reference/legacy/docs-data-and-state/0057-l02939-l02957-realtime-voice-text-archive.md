## Realtime voice text archive

`lib/voice/history-store.ts` owns `<CORTEX_DATA_DIR>/voice-history/<digest>.jsonl`.
The digest includes product, provider, provider-home identity and session ID;
project slug/cwd is deliberately excluded so session moves retain speech. Files
are private (0600, parent 0700), append completed records with fsync and stable
ID deduplication, reject symlinks/hardlinks, and repair only a torn final record.
No microphone PCM, output audio or auth material is stored here. Exact session
deletion removes its archive and continuity; other homes/products remain separate.
Standalone state policy and isolated source snapshots exclude `voice-history/`.

Protected chats carry optional `voiceHistory` inside the encrypted ChatLock
manifest. Locking captures/removes the normal derivative. Read-only unlocked
speech updates encrypted metadata without materializing provider files; a
write-window mirrors the derivative and reseal preserves the merge. Materialize
first syncs current encrypted speech into the derivative for crash recovery.
Locked/mismatched identities never fall back to plaintext. Old-version vault
rewrites/downgrades are not qualified by this change.

