## Windows process and release-test contracts

The app updater selects the immutable release asset by host platform:
`install.ps1` on Windows and `install.sh` elsewhere. Windows starts an attached,
noninteractive PowerShell bootstrap which uses native hidden `Start-Process`
to launch an independent worker. Worker and installer children use fixed
`-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned` arguments scoped
to those processes. The wrapper verifies the immutable installer's release
asset digest and size, captures and forwards stdout/stderr plus 20-second
heartbeats, and forwards `CORTEX_IN_APP_UPDATE`, the selected
public repository, and the current `CORTEX_DATA_DIR` through inherited
environment, waits for the child, and records the same start/done log sentinels
as the POSIX `curl | bash` path. Windows update status additionally includes
`platform: "win32"` for the error/retry presentation. Launch-failure observation
is Windows-only; POSIX background handoff remains unchanged. Neither platform
uses Node's `shell: true`.

`createComputerControlBridge().stop()` is asynchronous and idempotent. It
resolves only after the HTTP listener has stopped accepting connections,
in-flight responses have drained (or the bounded force-close stage has run),
idle sockets have closed, and `server.close()` has completed. Callers whose
lifecycle ordering matters must await it; `start()` waits for an in-progress
stop before binding again.

`POST /api/local-llm/release-smoke` is not a product API. It returns `404` in
every normal process. Only a packaged verification launch with
`CORTEX_WINDOWS_RELEASE_SMOKE=1` may use it to send one bounded prompt through
the existing local adapter into the already configured loopback model endpoint.
`CORTEX_WINDOWS_RELEASE_SMOKE_FILE` is likewise an internal Electron-main
report path. The verifier also supplies `CORTEX_WINDOWS_RELEASE_SMOKE_DIR` to
isolate Electron appData before singleton initialization. This requires a
packaged Windows smoke launch, a live-owner marker under the OS temporary root,
and a report path directly inside that owned directory. These switches add no renderer/preload surface, provider schema,
session event, or persisted conversation field.

