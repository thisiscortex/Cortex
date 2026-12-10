# System shape

Cortex is a local-first Electron application with a Next.js/React UI and local
HTTP layer.

## Processes

| Owner | Responsibilities |
| --- | --- |
| React renderer | Workspace, chat, settings and feature UI; no Node authority |
| Next route process | HTTP/NDJSON contracts, state services, engine orchestration |
| Electron main | Native windows/views, preload IPC, partitions, PTYs, OS/native bridges |
| Provider processes | Claude, Codex, Muse, `agy`, Grok, Kimi and local adapters |
| MCP children | Turn-scoped tools/capabilities with bounded environment authority |
| Sidecars | Messenger workers, remote control and product-specific managed services |
| Native helpers | Platform-specific bridges/drivers with their own qualification gates |

The renderer calls same-origin routes for server-owned behavior and a
context-isolated preload for native behavior. Next may call an authenticated
loopback Electron bridge. Provider processes do not receive preload or renderer
authority.

## Ownership rule

One subsystem owns each mutable state transition. UI state is not proof of a
provider transcript, process, install, call, release or native action. Readback
must come from the owning runtime.

Large coordinators (`components/SessionsApp.tsx`, `electron/main.js`,
`electron/internal-browser-main.js`) compose owners; they are not a license to
place new feature logic there.

## Entrypoints

- `app/layout.tsx`, `app/page.tsx`
- `electron/main.js`, `electron/preload.js`
- `instrumentation.ts`, `instrumentation-client.ts`
- `lib/engines/index.ts`, `lib/engines/types.ts`
- `lib/paths.ts`
- `next.config.mjs`
