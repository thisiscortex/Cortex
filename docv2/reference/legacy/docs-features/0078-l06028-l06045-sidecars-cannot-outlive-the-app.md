### Sidecars cannot outlive the app

Both messenger sidecars run detached, in their own process group, so a crashing
Next server cannot strand the Chromium or MTProto child that holds the login.
Three layers stop that isolation from producing a sidecar that keeps replying
after the app is gone — each covers a case the others cannot:

- the sidecar stops itself once orphaned, on IPC disconnect or a POSIX
  re-parent to PID 1. This is the only layer that survives a SIGKILL of the
  app. It is armed only for a manager-started sidecar, so a hand run from
  `start-bot.command` is unaffected;
- the manager kills the process group as the server process exits;
- a pid file lets the next app start find and stop a survivor. It is reaped
  rather than adopted, because the manager's IPC channel cannot be re-attached
  and an adopted sidecar could be neither stopped nor handed a password. A pid
  is signalled only after its command line is confirmed to be the recorded
  script, so a stale pid file cannot kill an unrelated process.

