# Electron development `write EPIPE`

Status: open development-runtime incident, observed 2026-12-09.

## Symptom

The Electron main-process dialog reports `Uncaught Exception: Error: write
EPIPE`; the visible stack ends at `console.error` in
`electron/observability/boundaries.js`.

That boundary is not the source of the original application failure. It records
a handled error and then calls the original `console.error`. If the terminal or
tool session that owned Electron's stdout/stderr has ended, that write targets a
closed pipe and raises the secondary `EPIPE`. The secondary exception can hide
the log call that triggered it.

## Current protection and gap

`scripts/electron-dev-diagnostics.cjs` absorbs errors from dead stdout/stderr so
Next cannot enter a recursive exception/logging loop. The normal launcher
preloads it into the Next process, but launches Electron main without that
preload. `verify:electron-launcher` passed its dead-stdio control and unrelated
exception tests on 2026-12-09; those fixtures do not prove Electron main.

## Recovery

Quit the failed development app and relaunch `bun run electron:dev` from a
terminal/session that remains alive. Clicking through the dialog does not
restore the closed output pipe.

## Required fix evidence

Install the same narrow dead-pipe guard in Electron main before any observed
`console.error`, without swallowing unrelated exceptions. Add a real Electron
main fixture that closes both inherited output readers, triggers a handled log,
proves no crash/loop, then throws an unrelated error and proves it still reaches
the normal fatal observer. Packaged Finder launches need separate confirmation;
this incident alone does not establish a packaged-app defect.
