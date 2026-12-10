## Core File viewer ownership

| Files | Ownership |
| --- | --- |
| `components/file-viewer/`, `components/media-preview/{useImageZoom,useImagePan}.ts` | Shared file affordance, per-window viewer/menu host, reader lifecycle, highlighted source lines/find, Markdown/media/PDF views, HTML source-first UI/Code switch, opaque `HtmlFilePreview` plus preview-local storage/gesture zoom, image fitted zoom/pinch/drag behavior, native-PDF percentage zoom, preview parity, worker and co-located styles. |
| `lib/file-viewer/{types,client,targets,resolve-missing-target}.ts`, `lib/stores/slices/file-viewer-slice.ts` | Bridge/target contracts, trusted native client, cwd/URI/location resolution, unique bare-basename recovery through the bounded project-file index, and ephemeral selection/menu state. |
| `electron/file-viewer-main.js`, `electron/file-viewer-main.test.js` | Trusted top-frame read/picker/external-open IPC, canonical regular-file policy, byte bounds, descriptor verification, per-sender grants, Escape forwarding and exact native-PDF child-frame zoom. |
| `packages/chat-markdown/src/highlightCode.ts`, `packages/chat-markdown/src/renderCodeTokens.tsx`, `packages/chat-markdown/src/highlightCode.test.tsx` | Shared lexical grammars and safe React/HAST rendering, including C/C++/Go/Rust/Java and JSX/TSX expression treatment. |
| `scripts/file-viewer/` | Isolated mounted Electron verifier using the production viewer, native reader and synthetic language/image/PDF/race fixtures, including fitted image zoom, native PDF zoom parameters and a missing root-level `SessionsApp.tsx` recovered uniquely as `components/SessionsApp.tsx`. |
| `electron/html-preview-main.js`, `lib/file-preview/client.ts` | Isolated HTML snapshot window plus workspace client actions. Run/Reload reuse one canonical snapshot window; Debug attaches detached Chromium DevTools to that same sandboxed webContents after the trusted-sender/path checks. |
| `plans/file-viewer/baseline-2026-10-27/` | Immutable before-state manifest, source hashes, highlighting fixtures/replay and regression logs; later proof is kept separately. |

