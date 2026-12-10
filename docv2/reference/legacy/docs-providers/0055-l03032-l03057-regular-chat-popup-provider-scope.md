### Regular chat-popup provider scope

Popup composer controls read the canonical session settings and provider model
catalog; explicit edits use the same PATCH routes as the workspace. Model and
reasoning defaults remain provider-scoped, while permission/tool/Ponytail
choices remain session-scoped. Eligible Claude/Codex rows also expose the same
app-wide Fast preference and save/rollback behavior as the main workspace. Live
voice is disabled for this surface.
The metadata-only session read avoids parsing an entire transcript just to
populate these controls. Pending approval readback is bound to the currently
controllable provider/session turn, independent of broker replay retention.

The regular chat popup uses the same durable local-session protocol for all
seven canonical `EngineKind` providers. It accepts no new draft or web/Cowork
target, never changes provider/session settings by opening, and observes a
peer-owned turn through the shared bounded live-turn broker instead of sending a
second POST. Its shared composer sends text and uploaded attachment paths to
the ordinary existing-session route, so the server-side session-turn gate remains authoritative.
An idle popup continues bounded peer discovery; after a peer terminal or replay
gap it refreshes the durable transcript before returning to discovery (a gap
then follows from the latest live edge rather than retrying the oldest replay).
Discovery also reconciles a newly completed request that finished between
polls. Authentication and provider failures remain visible after transcript
readback. Goal iterations share one observer request until `turn_finished`;
replay and canonical history are reconciled at the request's user boundary.

