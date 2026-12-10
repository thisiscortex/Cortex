# W3I documentation map (legacy)

> Maintained task routing moved to [`../docv2/README.md`](../docv2/README.md).
> This directory remains compatibility/reference input and is losslessly split
> with checksums under `docv2/reference/legacy/`.

These documents are the maintained, AI-oriented description of W3I. Their
goal is to let a new engineer or language model understand the product, find the
correct change surface, and begin safe implementation without rediscovering the
whole repository.

The source code remains authoritative. If code and docs disagree, verify the
runtime behavior, fix the docs with the code change, and mention the mismatch in
the handoff.

## Five-minute onboarding

Read in this order for a general task:

1. This page for vocabulary and document ownership.
2. `FEATURES.md` for the product capability and limitation.
3. `CODEBASE_MAP.md` for the owning files.
4. The topic-specific contract: `PROVIDERS.md`, `INTERFACES.md`,
   `DATA_AND_STATE.md`, `PRODUCT_VARIANTS.md`, or `THEMING.md`.
5. `DEVELOPMENT.md` before changing or verifying code.

For a narrowly scoped task, use the task router in the repository-root
`AGENTS.md` instead of loading every document.

## Coverage anchors

The maintained set is intentionally auditable:

- `CODEBASE_MAP.md` names every tracked source path under `app/`, `components/`,
  `lib/`, `electron/`, and `scripts/` or maps an API file through its exact route.
- `INTERFACES.md` has an exact route/method inventory and exact native-browser
  action list in addition to conceptual groupings.
- `THEMING.md` enumerates every root theme token and the non-CSS xterm/WebGL/
  native-window consumers.
- `DATA_AND_STATE.md` separates provider state, W3I state, imported projects,
  Electron `userData`, extension storage, renderer `localStorage`, secrets, and
  network egress.
- `FEATURES.md` records shipped behavior and explicit non-features; `plans/`
  does not count as proof that a feature shipped.

These anchors make drift detectable, but they are not permission to edit from
the docs alone. Read the named producer and consumer before changing a contract.

## Product in one paragraph

W3I is a local-first Electron desktop application whose UI and HTTP layer are
built with Next.js 15 and React 19. It browses and runs local agent conversations
through Claude Code, Codex, a feature-gated Meta Model API harness, an OpenAI-compatible Local LLM via a Codex harness,
Google Antigravity's `agy` CLI, xAI's Grok Build CLI, and Kimi Code CLI. It also browses and can
send to Claude.ai, ChatGPT/Codex web, Gemini, and Grok.com conversations, reads
Claude Desktop Cowork sessions, embeds a native multi-tab browser with extension and wallet
support, exposes opt-in desktop/Obsidian tools, tracks Git changes and usage,
builds an Obsidian-backed knowledge graph, and operates WhatsApp auto-reply and
Cortex Reflex sidecars. Its optional desktop pet is a separate always-on-top
Electron surface that remains visible above other applications and reflects the
active W3I turn without owning conversation data.

This `w3i-main` branch is canonically W3I in source as well as in packaged
artifacts. Cortex remains the separate application built from `main`. Shared
implementation still contains historical `CORTEX_*` environment variables,
IPC names, and feature namespaces for compatibility; those names do not make
W3I a Cortex build and do not authorize either application to share mutable
state.

## Vocabulary

- **Provider / engine**: one of the seven local agent backends implementing
  `EngineKind`: Claude, Codex, Meta Model API, Local, Antigravity, Grok, or Kimi.
- **Source**: a UI conversation origin. It includes local providers plus Cowork,
  Claude.ai, and ChatGPT. A source is not necessarily an `Engine`.
- **Local session**: an on-disk CLI/app-server conversation associated with a
  working directory and provider transcript.
- **Web conversation**: a remote Claude.ai, ChatGPT, Gemini, or Grok.com thread
  accessed through authenticated private APIs. Gemini and Grok.com allow text
  turns in existing conversations but not chat creation or attachments.
- **Cowork session**: a read-only Claude Desktop local-agent audit transcript.
- **Turn**: one user instruction and the provider work that follows it. A turn
  may contain many assistant messages, thinking blocks, tool calls, approvals,
  and a final answer.
- **Runtime memory**: hidden browser/action context appended to a prompt but
  stripped from user-visible transcript text.
- **Native bridge**: an Electron main/preload capability exposed to the renderer,
  usually with a web/lib fallback for development.
- **State directory**: mutable local data rooted at `CORTEX_PROJECT_DIR` in a
  packaged install and usually the repository root in development.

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

## Other documentation and authority

- [REA dependency installation](../plans/rea-dependency-autoinstall/README.md)
  describes task-scoped environment/tool installation and its
  [actual development verification](../plans/rea-dependency-autoinstall/VERIFICATION.md).
  Platform/release gates remain distinct from successful source and dev tests.

- [iOS Simulator](../plans/ios-simulator/README.md) records the embedded
  CoreSimulator pane, packaged AXe supply chain, turn-scoped agent tools,
  verification evidence and remaining build/run automation rollout.
- [Mobile Emulator](../plans/mobile-emulator/README.md) records macOS iOS/Android
  selection, the Windows-x64 Android backend, Gradle/ADB trust boundaries and
  physical release gates.

- [Cortex Design](../plans/cortex-design/README.md) links the app-owned 0.1.1
  implementation, live AG-UI verification and remaining design roadmap.
  Runtime/API/state documentation belongs to
  [thisiscortex/cortex-design](https://github.com/thisiscortex/cortex-design);
  the hosted App Store download is pending the maintainer's registry signature.
- `NEW_APP_PLAYBOOK.md` and `NEW_APP_WALKTHROUGH.md` are the required
  manifest-app integration and release references for new App Store products,
  and `NEW_APP_ICON.md` covers the store icon each of them ships with.
- `MINIAPP_NATIVE_LAYOUT.md` is the canonical Bun/package/script/layout contract
  for provider-authored Electron and Tauri Mini Apps.
- `APPSTORE_FINANCE_APPS.md` records the external Vibe-Trading integration
  boundaries, source pin and release status.

- `README.md` is the installation and public-facing quick start. It is not a
  complete engineering reference.
- `HANDOFF.md` captures detailed context around recent chat rendering and the
  native browser. Its invariants remain useful, but newer maintained facts
  belong in `docs/`.
- `scripts/computer-mcp/README.md` is the operator reference for that standalone
  MCP server; `scripts/obsidian-skills/README.md` covers the vendored Obsidian
  skills and how to update them.
- `plans/` contains feature investigations, alternatives, rollout plans, and
  historical verification notes. A plan may be partially implemented or stale;
  check code and the maintained docs before relying on it.

## Documentation maintenance rule

Any code change must include a docs impact review. Update the maintained file
that owns the changed contract in the same patch. New routes and modules also
belong in `CODEBASE_MAP.md`; changed public/internal interfaces belong in
`INTERFACES.md`; a new work area may require an `AGENTS.md` routing row.

This rule deliberately makes documentation drift a completion failure, not a
future cleanup task.
