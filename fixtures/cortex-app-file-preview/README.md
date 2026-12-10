# cortex-app-file-preview

A fixture app that claims a file-preview surface (manifest API 1.8), used by
`scripts/verify-file-preview.ts`.

Deliberately a separate fixture rather than a `filePreview` block added to
`cortex-app-probe`: that one is pinned at `cortexApiRange >=1.2 <2`, and a file
preview surface would force it to `>=1.8 <2` — changing the range every other
route and manifest assertion in the suite reads.

`control/server.mjs` is never executed by the verifier, which stubs the service
with its own loopback server so it can drive the failure cases (non-loopback
URL, wrong port, a handler that never answers). It exists so the manifest's
declared start command names a file that is really shipped.
