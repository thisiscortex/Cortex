# Electron shell and native overlays

Electron main owns application/window lifecycle, menus, IPC, native overlays,
terminal/browser views, single-instance behavior and product identity. Preload
exposes narrow context-isolated namespaces; renderer callers do not get Node.

Feature controllers should remain separate modules composed by
`electron/main.js`. Sender/origin/shape validation belongs in main/policy code,
not only the renderer.

Owners: `electron/main.js`, `electron/preload.js`, feature `*-main`/preload/
policy modules and `components/NativeViewOcclusion.tsx`.

Verify: `node --check` touched JavaScript, focused IPC/controller tests, dev and
packaged smoke, plus real display/native behavior where relevant.
