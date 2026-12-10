## Voice conversation persistence boundary

The realtime session records finalized speech through `history-service.ts`,
which routes normal sessions to `history-store.ts` and protected sessions to
ChatLock's encrypted manifest. `/api/voice/history` provides bounded read-only
pages. `useSavedVoiceHistory` fences requests by chat identity/generation and
clears on lock revocation. `history-merge.ts` projects saved speech into timeline
overlays and marks exact nearby provider matches, preserving provider array
length and transcript identities for transcript actions. The active call owns
its live overlay; persisted copies of that call are suppressed until it ends.
Readonly voice context can merge archived speech separately.
