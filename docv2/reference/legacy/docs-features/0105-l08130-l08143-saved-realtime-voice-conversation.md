## Saved realtime voice conversation

Completed realtime user and assistant speech is now saved as text in an app-owned
voice archive and restored when reopening a chat or reloading the renderer. Small
speaker badges beside both avatars identify voice rows, including restored rows.
Typed messages retain their ordinary avatars. This indicator is not a playback
button. The archive contains recognized/produced text, not audio or proof that
every syllable reached the speaker. Interrupted unfinished fragments and speech
from before this archive existed are not automatically recovered. Read/save
failures are visible; voice can continue when saving fails.

The archive supplements provider history without changing provider transcript
indices, Fork, Rewind or Export provenance. It participates in voice startup and
read_session recall; it does not rewrite CLI/provider transcripts.
