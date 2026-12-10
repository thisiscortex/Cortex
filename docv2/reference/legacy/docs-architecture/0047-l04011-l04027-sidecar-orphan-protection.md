### Sidecar orphan protection

ChatGPT web sends use a per-request `scripts/codex_send.py` child. Electron
startup and shutdown leave processes from the retired browser daemon and its
Chromium profile alone. Their command-line names do not identify which product
or installation owns a process.

`lib/sidecar-process.ts` is shared by both messenger managers. A detached
sidecar used to survive its app: nothing stopped it when the Next server died,
so it was re-parented to PID 1 and kept answering as the user's own account,
invisible to an app that no longer knew it existed, while a later start would
add a second one on the same login. Three layers close that — the sidecar's own
orphan guard (`bot/shared/orphan-guard.js`), the manager's parent-exit cleanup,
and a pid file reaped on the next start. `FEATURES.md` describes what each
covers. The manager hooks only `exit`, never SIGINT/SIGTERM: installing those
listeners would suppress Node's default termination for the whole server.

