### Network unavailable (`network_unavailable`)

A Codex turn or app-server request that fails because the provider cannot be
reached rejects with `status: 503`, `code: 'network_unavailable'`, a fixed
user-facing message and the raw provider sentence in `detail`
(`codexProtocolError` in `lib/engines/codex-app-server.ts`, classifier in
`lib/network/network-unavailable.ts`). The session routes forward the code in
their in-band `error` event / JSON body as for any coded error; the renderer
shows `NetworkErrorCard` for that code (or a raw message the classifier still
matches) and `lib/fixable-error.ts` never offers AI repair for it. There is no
route or IPC: the floating banner reads `navigator.onLine` and the
`online`/`offline` window events.

