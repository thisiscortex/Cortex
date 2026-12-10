## Shared contract

Every native Mini App root contains:

```text
index.html                  # transcript-proven Install as app anchor
package.json
bun.lock                    # the only JavaScript dependency lockfile
src/                        # app-owned renderer/frontend source
dist/                       # generated; never trusted as source
```

`package.json` must declare:

```json
{
  "private": true,
  "packageManager": "bun@1.3.14",
  "scripts": {
    "cortex:build": "<build project-root index.html into dist/index.html>",
    "cortex:run": "<start this native app and remain attached>"
  }
}
```

Cortex always executes `bun run cortex:build` and `bun run cortex:run`. The
script bodies are project-owned native code, included in the source hash and
available through the source/code view; the native disclosure shows only the
fixed Cortex entry names and source hash, never renderer-supplied argv. They may
use Bun, Node, a framework CLI or the runtime's local binary, but may not invoke
npm, npx, pnpm or Yarn. `package-lock.json`,
`npm-shrinkwrap.json`, `pnpm-lock.yaml`, `yarn.lock` and legacy `bun.lockb` make
native preflight fail. Dependency preparation remains the separate fixed
`bun install --frozen-lockfile --ignore-scripts` gate.

Source authoring may run exactly `bun install --lockfile-only --ignore-scripts`
to create or refresh `bun.lock`. This resolves dependency metadata but must not
populate `node_modules` or run lifecycle scripts. No other dependency, build or
run command is allowed before Cortex's native trust gate.

Before packaging, Cortex removes any stale managed `dist/`, runs
`cortex:build` in the exact trusted workspace and accepts only a regular
`dist/index.html` tree with at most 10,000 files and 1 GiB. Symlinks, devices,
FIFOs and other special entries fail closed. The verified artifact receipt
hashes the resulting bundle; generated `dist/` never becomes authored evidence.

Builder also owns `appstore/` in a synced Electron app: the manifest-driven
App Store source (`docs/NEW_APP_PLAYBOOK.md`) that wraps the released `.app`.
It is rewritten on every sync, stays out of `dist/` and the packaged app, and a
Store preflight refuses a release whose copy was edited.

