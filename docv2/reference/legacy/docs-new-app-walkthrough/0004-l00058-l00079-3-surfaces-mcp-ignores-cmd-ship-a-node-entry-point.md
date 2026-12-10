## 3. `surfaces.mcp` ignores `cmd` — ship a Node entry point

The schema takes `cmd`, and `installedAppMcpSpecs()`
(`lib/appstore/engine/mcp.ts`) throws it away. It always spawns Cortex's own
`findNodeBin()` with `args[0]` resolved inside `current/`, and **drops a server
whose path is missing without an error**.

So this cannot point at `node_modules/.bin/<something>`. The app ships a shim:

```js
// mcp/server.mjs — the manifest's args[0]
import { pathToFileURL } from 'node:url';
await import(pathToFileURL(launcherPath()).href);
```

Importing rather than spawning matters: the upstream launcher already spawns the
real binary with `stdio: 'inherit'`, so an in-process import gives the binary
this process's stdio — no extra pipe hop, no second process to leak.

The env the spawn provides is fixed and small: `ELECTRON_RUN_AS_NODE`,
`CORTEX_APP_ID`, `CORTEX_APP_CURRENT_DIR`, `CORTEX_APP_DATA_DIR`.

