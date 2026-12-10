## Migration from older projects

An older native Mini App remains usable through its already installed
last-known-good runtime, but a new source revision cannot receive native trust
until it adopts this layout. Migration is source-only: remove foreign lockfiles,
set the exact Bun declaration, rename project commands behind `cortex:build` and
`cortex:run`, move the Electron main entry to `electron/main.cjs` or set Tauri
`frontendDist` to `../dist`, then regenerate `bun.lock`. Source changes require
the normal exact-revision trust, dependency, build and install confirmations.
