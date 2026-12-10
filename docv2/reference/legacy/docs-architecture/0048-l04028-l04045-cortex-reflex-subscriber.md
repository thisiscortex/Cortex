### Cortex Reflex subscriber

`lib/subscriber-manager.ts` registers the signed-in account and starts
`subscriber/index.js`. The sidecar listens for Socket.IO `session:resume`
events, serializes work per session, validates provider enablement, resolves the
session cwd, and resumes Claude directly or Codex/Local through the Cortex API.
Codex uses the session route with `permissionMode: default`, preserving the
app-server paginated-thread and writer ownership path. The subscriber does not
start a second Codex CLI writer or retry a failed HTTP turn through the CLI.
The subscriber script is provisioned runtime content, not a Next module. Its
manager resolves `child_process.spawn` from Node at runtime, so development
Turbopack cannot rewrite the worker path to a synthetic `/ROOT/` import. The
web and Electron launchers still remove Turbopack selectors inherited from a
packaged parent, then choose development Turbopack with an explicit CLI flag.

These processes may outlive a renderer navigation, so their managers anchor
process state on `globalThis` to survive Next hot reloads.

