### CLI lifecycle path

The About modal's CLI Updates section follows a separate, explicit lifecycle:

```text
CliUpdatesSection -> /api/cli-updates -> lib/cli-update-manager
                  -> resolved vendor CLI / fixed official installer -> re-probe
```

Provider CLI replacement has two owners — this manager and the platform
installer — and one shared interlock on macOS. `cli-update-locks/<provider>` in
the data dir is written by `install.sh` before it touches a CLI and read by
`isCliUpdateRunningForProvider()`, so the existing `cli_update_in_progress`
gates on session start and realtime voice cover installer-driven updates too,
and an About job refuses to run against a provider the installer holds. A lock
counts only while the recorded installer process is alive (or, with no readable
pid, while the file is recent), so a crash cannot block chat. The installer
takes the lock before testing whether the CLI is running, which leaves no window
for a turn to start between that test and the swap; a CLI found running is
skipped for that run. `install.ps1` does not implement the interlock yet, so a
Windows self-update updates the managed CLIs unguarded, as it always has.

The manager owns executable provenance, vendor version checks, hard-coded
updater commands, bounded job output, and post-update resolution. The renderer
can request only a provider and `install`/`update`; it never supplies a shell
command, path, or download URL. The manager rejects an update during an active
turn, serializes all CLI replacement jobs, and never replaces an explicit
`*_BIN` override or an unrecognized externally managed path. Local-model turns
consume the Codex app-server binary, so their turn lock and Codex's update lock
are the same resource. Session routes check that lock immediately before
registering a turn, closing the turn/update race in either direction. In-app
Codex jobs are non-interactive; the older Windows layout requiring a vendor
prompt is preflight-blocked and routed to the platform installer.

