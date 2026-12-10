## Reviewed changes

| Commit | Boundary and evidence to preserve |
| --- | --- |
| `9eab126d` | ChatView decomposed into `components/chat/`; the old entry is a four-line compatibility export. AGENTS previously still called it an untouched 7,600-line coordinator; that ownership guidance is now corrected. |
| `a0af6bb7`, `b65da007` | Electron runtime-only dependency manifest, selected VAD assets, shared support archive and runtime-only installer |
| `bb69da61`, `d57c0a0e` | Serialized response cache, streamed reads/JSON delivery, worker retirement, history/provider scheduling |
| `ed8c4761` | Header-only goal cwd and process-global Codex app-server pool; dev HMR retention remains an open finding |
| `dc11ae81` | Messenger workers/dependencies now app-owned; preserve Core managers, orphan protection, install lifecycle and external verifier source requirement |
| `3b50c12f` | AI Trader payload app-owned; Core retains native lifecycle, inference, wallet/approval and migration |
| `6602598b` | Travel Flights app-owned; preserve retry-bounded legacy migration from settings |
| CapForge migration series through `1aa30d4e` | App-owned package has live evidence; Core legacy source/runtime cannot be removed until migration and fallback are qualified |

