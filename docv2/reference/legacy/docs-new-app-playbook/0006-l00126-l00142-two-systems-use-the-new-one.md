## Two systems — use the new one

Cortex currently carries two, unrelated ways a product can exist. Only one of
them is for new work:

| | Legacy catalog | Manifest-driven App Store (use this) |
|---|---|---|
| Declared in | `lib/appstore.ts` (`StoreProduct`, `installer: 'script'`) | its own `cortex-app.json`, discovered by `lib/appstore/registry.ts` |
| Install/runtime code lives in | Cortex core (`lib/<product>-*.ts`, bespoke `app/api/appstore/<product>-*` routes) | the product's own repo |
| Examples | Postiz, Call Assistant, Crucix | GitNexus (`cortex-app-gitnexus`), OpenBot |
| Status | Being migrated off, one product at a time | The only path for new products |

If you're building something new, it is a manifest-driven app, full stop. The
legacy path exists only because older products haven't been migrated yet —
see `docs/ARCHITECTURE.md` for what that migration involves for a given
product; it is materially more work than building new on the manifest system.

