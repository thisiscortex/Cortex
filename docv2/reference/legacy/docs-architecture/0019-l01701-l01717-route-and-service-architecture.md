## Route and service architecture

App Router handlers are thin-to-medium adapters over `lib/` modules. The
preferred layering is:

```text
component -> /api route -> domain module / engine -> filesystem, CLI, remote API
```

Routes own HTTP parsing and response semantics. Domain modules own reusable
behavior and provider/process details. Shared renderer/server shapes live in
`lib/types.ts`; subsystem-specific shapes live beside the subsystem.

Route handlers explicitly use the Node runtime because most features need the
filesystem, child processes, OS paths, or local network access. They are forced
dynamic to avoid caching local mutable state.

