## Debugging boundaries

When diagnosing a failure, identify the layer first:

```text
renderer -> Next route -> domain module -> provider/native sidecar -> persisted/external system
```

- Browser UI works but actions fail: inspect `/api/internal-browser`, its loopback URL/port, then Electron browser logs.
- Terminal UI opens but has no PTY: check Electron IPC, `node-pty`, and packaged native assets.
- Session list is wrong: identify the selected source before editing provider discovery.
- Stream ends incorrectly: compare runner events with the NDJSON contract in `INTERFACES.md`.
- Settings revert: inspect `lib/paths.ts`, settings normalization, write atomicity, and environment overrides.
- Theme mismatch: find the semantic token, then component literal and light-theme override.

