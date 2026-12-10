## Extension boundary

Shared coordinators load product entrypoints instead of containing scattered
product conditionals. The stable entrypoints are:

- `products/<product>/extensions.ts` for App Store and renderer declarations;
- `products/<product>/electron-extensions.js` for native lifecycle owners;
- `products/<product>/preload-extensions.js` for context-isolated bridge
  fragments.

Registries reject duplicate IDs, entries belonging to a different product, and
preload key collisions. Electron extensions use `start()` and `dispose()`;
disposal runs in reverse registration order. W3I entries remain empty on
`main`; `w3i-main` adds imports only through those entry files. Next routes for
W3I features remain additive route files which validate input and delegate to
W3I domain modules.

Do not introduce `.gitattributes merge=ours`, dynamic filesystem discovery,
positional registration, or `if (product === 'w3i')` branches in shared
coordinators. A new product capability belongs in its product entrypoint and a
separate feature module.

