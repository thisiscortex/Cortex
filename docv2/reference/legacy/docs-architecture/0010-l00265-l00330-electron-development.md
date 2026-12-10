### Electron development

`bun run electron:dev` uses `scripts/electron-dev.js` to coordinate the Next
development server and `electron .`. The launcher resolves one product profile
and passes the same immutable product environment to both children; neither
child independently infers the checkout. Electron loads the renderer through HTTP,
exposes `window.claudeSessions` through `electron/preload.js`, and starts native
browser, terminal, and computer-control controllers. The launcher generates one
web-history bridge token and gives it to both child processes; cookies still
remain inside Electron's persistent browser partition. The launcher also sets
the launch-only `CORTEX_ELECTRON_DEV_INSTANCE=1`; before singleton acquisition,
Electron names that non-packaged process `Cortex Development` (or the active
profile equivalent) and assigns separate `userData`/`sessionData` plus a
development AppUserModelID. This lets an installed Cortex and its source dev
window run concurrently without sharing Chromium state or a singleton lock.
Provider homes, `HOME`, and the checkout-backed `CORTEX_PROJECT_DIR` remain
shared so the dev window can exercise the same local sessions, while mutable
Cortex state moves to `~/.cortex-ai-sessions-development` through its isolated
`CORTEX_DATA_DIR`. Packaged launches ignore the flag. It resolves state from
an explicit environment override or the current checkout's `.env` and never
consults the packaged app's `~/.cortex-ai-sessions.env`. The coordinated server
selects the first free port in the active profile's development range (Cortex
`31000–31999`, W3I `33000–33999`); setting `PORT` selects an exact override for
both Next and Electron while preserving the preflight occupied-port check. Each
Next development process compiles into a port-scoped tree such as
`.next-dev/31000/`, isolated both from parallel dev servers and from the `.next/`
tree used by production and packaged builds. A concurrent build or dev process
therefore cannot remove route modules from the running Electron server. On
Windows only, the launcher removes the selected free port's stale
`.next-dev/<port>/cache/` before spawning Next. Turbopack is the default
development compiler; `CORTEX_DEV_TURBOPACK=0` selects the explicit Webpack
diagnostic fallback, whose hook disables filesystem caching. This bounds the cache
pack that otherwise grows by multiple GiB during a long UI run. The selected
port's server/static/type outputs and every other port tree remain untouched;
macOS and Linux retain their existing Webpack fallback cache behavior.
The Turbopack engine receives a 4 GiB task-graph target so a long-lived full UI
run evicts compilation work instead of growing without bound. This is not an
RSS hard cap: Node, rendered modules and native mappings remain outside it.

`bun run electron:dev:fast` is the release-speed complement to HMR mode. It
stages the existing `.next/standalone` through the same reviewed copy-assets
boundary used by packaging—including generated transcript parser assets—and
starts that production server as the Next sibling while Electron remains non-packaged with
the same development identity, bridge credentials and isolated mutable state.
`electron:dev:fast:rebuild` refreshes the production renderer first. Source
changes require that rebuild; the fast mode deliberately owns no HMR path.

Development shutdown is ordered by `electron/dev-shutdown.js`. On launcher
`SIGINT` or `SIGTERM`, `scripts/electron-dev.js` sends `SIGTERM` to the positive
Electron-main PID only and leaves both detached process groups and Next alive.
The launcher resolves and spawns Electron's native executable directly; it does
not retain `node_modules/.bin/electron`, whose Node shim does not forward this
signal to the native main process on macOS. This makes the retained positive PID
the process that actually owns the cleanup handler below.
Electron main first awaits the Local Concierge host's idempotent `close()`
boundary; that boundary drains an already-authenticated command, makes at most
the controller's one semantic app-quit cleanup/hangup attempt, and awaits
adapter disposal/system-audio restoration. Only then does main enter the normal
`app.quit()` lifecycle. The launcher waits up to 150 seconds, which exceeds the
reviewed 60-second command plus two 30-second cleanup bounds and normal bounded
quit cleanup. After main exits, the launcher can safely reap its detached
renderer/helper group and Next; if main does not exit, the same group kill is
the bounded last resort only after that outer grace expires. This path issues
no dial, reconciliation, or arbitrary native-host request. Packaged app quit
behavior is unchanged by the development-only signal handler.

