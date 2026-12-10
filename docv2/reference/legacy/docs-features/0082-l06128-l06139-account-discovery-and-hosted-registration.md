### Account discovery and hosted registration

Once per app open, Cortex attempts to resolve the signed-in Claude and Codex
account emails for display in the Cortex Reflex UI. It also best-effort registers
each resolved `{ email, provider }` with the hosted
`/api/resume-subscribe` service. This startup registration happens independently
of whether Cortex Reflex is enabled; a network failure is ignored so local app
startup remains usable. Startup never opens macOS Keychain for Claude: it uses
the bounded cached email or an already-valid decrypted-cookie cache and leaves
Claude unresolved until an explicit Claude/Cortex Reflex action when neither is
available. `DATA_AND_STATE.md` documents the egress, cache, and override.

