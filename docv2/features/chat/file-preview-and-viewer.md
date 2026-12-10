# File preview and File viewer

Transcript file targets resolve to bounded preview/open/reveal actions. File
viewer owns text/media/HTML presentation and missing-target recovery. A label or
provider path is not authority to read outside the validated target boundary.

Owners: `lib/file-preview/`, `components/file-preview/`, `app/api/file-preview/`,
`lib/file-viewer/`, `components/file-viewer/`, `electron/file-viewer-main.js`.

HTML preview stays sandboxed; native reveal/open goes through preload/main. A
missing path can be resolved only through the bounded recovery flow.

Verify: `bun run verify:file-preview`, File viewer verifiers, Markdown link
regressions, typecheck/build and real Electron open/reveal.
