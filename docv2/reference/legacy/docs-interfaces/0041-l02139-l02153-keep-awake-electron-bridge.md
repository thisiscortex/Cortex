## Keep awake Electron bridge

The main-window preload exposes `window.claudeSessions.keepAwake`:

| Method | IPC channel | Purpose |
|---|---|---|
| `status()` | `keep-awake:status` | Returns `{enabled, active}`; `active` is true while main holds the power-save blocker. |
| `set({enabled})` | `keep-awake:set` | Persists the boolean opt-in and returns the new status. Any non-boolean `enabled` throws `KEEP_AWAKE_INVALID`. |

Only the current main workspace top frame on the app origin may invoke them
(`KEEP_AWAKE_FORBIDDEN` otherwise). While enabled, main reads the same
`GET /api/session/running` snapshot as the desktop pet; it treats any item whose
`state` is not `stopping` as running and keeps the last state across a failed
poll.

