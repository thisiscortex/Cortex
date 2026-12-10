## Maintained documents

| Document | What it answers | Update when |
| --- | --- | --- |
| `FEATURES.md` | What can the product do, how does it behave, and what are the limitations? | User-visible behavior or support changes |
| `ARCHITECTURE.md` | Which processes/layers exist and how does data move through them? | Ownership, process, boundary, port, or packaged/dev behavior changes |
| `PROVIDERS.md` | How does every local/web conversation backend work? | Provider auth, storage, models, turns, transcripts, goals, steering, or tools change |
| `CLAUDE_DESKTOP_BRIDGE.md` | How do local Claude Desktop tool approvals, native observation and Stop work, and what has been physically qualified? | Desktop hook, controls, installation, platform support or verification changes |
| `SESSION_METADATA.md` | Where are session directories recorded, and which source wins when opening or resuming a project? | Capture lifecycle, native metadata adapters, cwd fallback, Windows paths or metadata state changes |
| `INTERFACES.md` | What are the HTTP, NDJSON, IPC, and native bridge contracts? | Routes, events, methods, payloads, or status semantics change |
| `CODEBASE_MAP.md` | Where is each subsystem implemented? | Files/modules/routes move or ownership changes |
| `DATA_AND_STATE.md` | What is persisted, generated, sensitive, or cached, and who owns it? | Paths, formats, migration, secret, or cache behavior changes |
| `PRODUCT_VARIANTS.md` | How do Cortex and W3I select identity, isolate state, register extensions, and integrate branches? | Product identity, packaging, extension seams, or cross-branch workflow changes |
| `THEMING.md` | How do dark/light themes, tokens, font scaling, motion, and special renderers work? | Visual-system behavior changes |
| `DEVELOPMENT.md` | How do contributors run, test, package, and document changes? | Tooling, commands, dependencies, CI, signing, or packaging changes |
| `RELEASE.md` | How is a Cortex or W3I version tagged, built on macOS and Windows, published through the draft release candidate, verified and recovered? | Release scripts, flags, assets, tokens, or the release procedure change |
| `OBSERVABILITY.md` | How are errors captured, projected, gated, queued and delivered to Sentry, and which runtime/platform gaps remain? | Reporting boundaries, policy, consent, configuration, artifacts or qualification changes |

The repository-root `CONTRIBUTING.md` defines the documentation-sync rule, and
`AGENTS.md` maps concrete task types to the documents and implementation files
they require.

