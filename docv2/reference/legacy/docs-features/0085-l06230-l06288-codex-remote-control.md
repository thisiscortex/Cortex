### Codex Remote Control

Settings → Remote control → **Codex Remote Control** lets the ChatGPT app (iOS/Android)
pair with this computer and open, continue and approve every local Codex
session from the phone. Cortex adds no backend: it drives the Codex CLI's own
app-server daemon with remote control enabled, on the user's ChatGPT login.
Unlike Claude Remote Control this is machine-level, not a per-session switch:
one daemon per `CODEX_HOME` serves every thread, and paired devices see all of
them, with history.

- **Switch.** On runs `codex remote-control start --json`; off runs
  `codex app-server daemon disable-remote-control` (the daemon keeps running
  for other local clients). The daemon's own
  `~/.codex/app-server-daemon/settings.json` (`remoteControlEnabled`) is the
  source of truth, so the CLI, the ChatGPT desktop app and Cortex agree, and it
  survives restarts. `lib/codex-remote-control/manager.ts` reads status, paired
  devices and pairing over the daemon's control socket
  (`~/.codex/app-server-control/app-server-control.sock`, WebSocket frames,
  `experimentalApi` required for `remoteControl/*`).
- **Pairing.** *Pair a phone* calls `remoteControl/pairing/start` and shows only
  the short manual code (`XXXX-XXXX`, about 10 minutes) with a countdown; the
  full pairing code stays in server memory to poll `remoteControl/pairing/status`
  and is dropped once claimed or expired. Neither is logged or persisted. Paired
  devices are listed from `remoteControl/client/list` and can be removed
  (`remoteControl/client/revoke`).
- **One writer per thread.** The ChatGPT app loads every thread it opens on the
  daemon and keeps it loaded; a loaded thread holds the daemon's rollout writer,
  so a separately spawned app-server can no longer resume it (`thread … already
  has an active writer`). While Remote Control is on, Codex turns, compaction,
  goal and rename operations on a thread the daemon has loaded therefore run on
  a daemon connection (`daemonClientForThread` in
  `lib/engines/codex-app-server.ts`); everything else keeps its own spawned
  app-server. Turns sent from the phone appear in Cortex through the existing
  rollout live-following.
- **Daemon-routed turns.** They reuse the same JSON-RPC, approval and steering
  handling. Stop and timeout send `turn/interrupt`, because closing the
  connection does not stop a daemon turn (the daemon even recovers in-flight
  turns after a restart). Quitting Cortex does the same: `before-quit` calls
  the private `POST /api/host/quit` (`ELECTRON_HOST_QUIT_TOKEN`, Electron main
  and the server only), which stops every daemon turn through the Stop path
  (`interruptDaemonTurnsForShutdown`), bounded so quitting never hangs. A
  force-killed Cortex cannot do this, and its daemon turn keeps running. Codex drops the message that was still streaming
  from the rollout, although the phone keeps showing it, so Cortex adds that
  partial reply back as an assistant message (see PROVIDERS.md, Turn execution). An approval answered on the phone first arrives as
  `serverRequest/resolved`; Cortex withdraws its card and sends no stale reply.
  Cortex's per-spawn app MCP servers and env are not attached to these turns,
  since the daemon's threads run with its own configuration; isolated Codex
  homes (Meta, Local) and ChatGPT Web model routing never use the daemon.
- **Updates.** The daemon updates itself (auto-update on by default) and
  restarts, dropping every connection; an in-flight Cortex turn then ends with a
  connection error while the daemon continues it, visible through
  live-following. The section shows when the daemon and CLI versions differ.

Verification: `bun run verify:codex-remote-control` (manager and the engine's
daemon route end to end in Node against a fake daemon socket and
`scripts/codex-remote-control/fake-codex.mjs`). The live check: enable it,
confirm *Connected*, pair the ChatGPT app with the code, open an existing Codex
session on the phone, then send from Cortex and approve on the phone.

