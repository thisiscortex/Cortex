## Installed HTML app ownership

- `lib/installed-apps/`: schema, product-userData paths, atomic store,
  provider detector registry, provenance service, content-addressed snapshots,
  outside-Project/Home classification and immutable managed Project copies,
  external-asset vendoring, grants, private route auth, version-lineage
  suggestion, direct-LLM integration inspection, bounded AI icon generation,
  authoring guidance, the installed-app adapter/cache for the shared AG-UI
  gateway, and Cortex-owned runtime conversations. `conversation-id.ts` defines
  the client-safe read-only identity; `conversations.ts` persists app/provider/
  thread transcripts beneath the source Project's `llmInvoke` child plus bounded
  Electron-userData references. `miniapp-manifest.ts` validates the optional
  exact-field, command-free project manifest; `project-detector.ts` derives a
  simple/web/Electron/Tauri/ambiguous project and path-free public summary from
  the verified HTML/cwd; `runtime-decision.ts` keeps hosted default, existing
  native detection, Cortex suggestion and explicit message-bound user request
  as distinct pure states without starting native code.
  `hosted-project-graph.ts` owns bounded recursive HTML/CSS/ESM/Worker/static-
  asset discovery, exact include resolution, stable non-symlink reads and
  `/project/` reference rewriting while preserving the legacy flat snapshot hash.
- `lib/installed-apps/local-runtime/{project-source,package-contract,electron,
  inspect,types,service,workspace,dependencies,adapter-runtime,artifact}.ts`:
  deterministic bounded native-source manifest, generated/dependency/credential
  exclusions, shared Bun 1.3.14/root-entry/`cortex:build`/`cortex:run` contract,
  compiled Electron 45 recipe preflight and path-free Inspect
  summary; exact-hash trust/status and stable-read atomic managed workspace copy;
  exact-lock, script-free frozen Bun install; official checksum-bound Electron
  runtime/consent receipts; private isolated dev launch plan; local `.app`
  receipt/plan validation; native install receipt/status and two-phase runtime
  record completion. Only the hash-bound standard project build/run entries may
  execute after their native consent; no DMG, publish or Builder command runs.
- `lib/installed-apps/local-runtime/{tauri,tauri-dependencies,tauri-artifact,
  tauri-runtime}.ts`: Tauri v2
  config/Cargo/CLI/lock/capability/plugin/sidecar preflight, shared exact-runtime
  workspace trust, pinned Rust 1.92.0, isolated fixed Bun/Cargo fetch commands,
  owner-only dependency receipt, frontend snapshot/default window/icon policy,
  artifact/install receipt and exact native-run consent/launch plan.
- `electron/installed-app-tauri-artifact.js`: pinned Cargo-locked, app-only Tauri
  build owner with project-hook suppression, standard bounded `dist/` input,
  adapter icon/window inputs,
  identity/architecture/hash/signature readback and atomic rollback.
- `electron/installed-app-build-output.js`: shared `bun run cortex:build` owner;
  removes stale managed output, bounds regular `dist/index.html` and copies it
  without following symlinks.
- `electron/installed-app-icon.js`: the shared app icon drawing (SVG motifs and
  initials, rendered by AppKit on macOS);
  `lib/installed-apps/local-runtime/artifact-identity.ts` binds built bundles to
  name and icon, and `lib/builder/miniapps/icon.ts` writes the release icon.
- `electron/installed-app-local-artifact.js`: fixed macOS/Windows x64 local packager,
  source/build-output/dependency bounds, derived app/helper identity, icon,
  ad-hoc signing,
  architecture/hash inspection and atomic last-known-good rollback.
- `electron/installed-app-windows-files.js`: bounded link-free Windows runtime
  copying, x64 PE inspection and temporary short Bun build paths.
- `electron/installed-app-filesystem.js`: raw external disk I/O on packaged
  Windows, separate from ASAR-aware reads of Cortex's bundled bridge assets.
- `electron/installed-app-windows-processes.js`: executable-owner/PID/creation-time
  bound Windows process detection, activation and tree teardown.
- `electron/installed-app-native-runtime.js`: exact-owner native bundle
  verification, running-app detection and activation, process-tree stop,
  LaunchServices/Spotlight registration,
  bundle-identity launch, atomic install/update, receipt promotion,
  last-known-good rollback, self-repairing verified Open and uninstall.
- `electron/installed-app-native-broker.js`,
  `electron/installed-app-native-bridge.js` and
  `electron/installed-app-native-bootstrap.js`: exact source/artifact-bound
  private socket capability for host-only actions, fixed packaged-main bootstrap,
  UUID-owned Electron profile, local-first portable storage/top-frame IPC,
  Cortex focus and offline `host_unavailable` only for host actions. The bridge,
  bootstrap and storage runtime are copied into the verified artifact; no token,
  owner path or credential is persisted or exposed to renderer JavaScript.
- `electron/installed-app-dev-runner.js`: one app-ID-owned detached Electron or
  Tauri development process group, exact-run reuse, restart, tree Stop, run/PID/exit
  diagnostics, bounded redacted live plus owner-only file output and
  uninstall/controller cleanup. Renderer status/log tails are path-free.
- `@cortex/miniapp-cli-sdk` (source of truth: the standalone repository
  `github.com/thisiscortex/cortex-miniapp-sdk`, consumed here as the exact git tag
  pinned in `package.json` and installed at
  `node_modules/@cortex/miniapp-cli-sdk`; move the pin with
  `node scripts/bump-miniapp-cli-sdk.mjs vX.Y.Z`, never edit the installed copy):
  dependency-free standalone Mini App SDK. The
  process core and adapter registry own direct Codex/Claude/Muse Code/
  Antigravity/Grok/Kimi CLI discovery (Local LLM excluded), stdin/NDJSON or
  private prompt-file normalization, fixed authority, provider-native persistence/
  resume and process-tree policy;
  `sidecar.mjs` provides fixed Tauri/Electron stdio RPC; `browser.mjs` is the
  Node-free transport facade; `docs.html` is the self-contained human + coding-
  agent contract with embedded machine-readable JSON. It imports no Cortex runtime and calls no Cortex
  API; Codex resume can use the owner-only local held-writer handoff protocol.
  `electron/copy-assets.mjs` packages the manifest allowlist for registry-free
  project vendoring.
- `components/installed-apps/inspectSessionCandidates.ts` and
  `useMiniAppSession.ts`: bounded session-candidate inspection/retry and stable
  same-session project-bar selection across transcript refreshes;
  `lib/installed-apps/session-artifact.ts` invalidates candidate discovery when
  the transcript worker prepends older history.
- `lib/installed-apps/project-associations.ts`, `inspection-payload.ts` and
  `app/api/installed-apps/project/route.ts`: private atomic Project-to-entry
  persistence, cross-session cwd resolution, original-source reinspection and
  the shared path-free inspection projection. `native-setup-action.ts` drives
  the toolbar's actionable Install → Prepare → Dependencies → Build → Install
  sequence without bypassing Electron confirmations and maps detected runtime
  to the visible Web app / Electron app / Tauri app identity.
- `electron/installed-app-native-setup.js`: localized default-Cancel native
  setup confirmations, renderer option sanitizing, source-hash-bound chained
  consent, in-flight step joining, the cancellable build step tracker and
  failure-with-log messages. `lib/installed-apps/local-runtime/progress.ts`,
  `host-environment.ts` and `app/api/installed-apps/[id]/runtime/progress/`
  are the host side: dependency progress/cancel and Bun/Rust host checks
  folded into Inspect's `buildEligible`.
- `components/installed-apps/NativeStepProgressView.tsx` and
  `InstallAppError.tsx`: running-step output and failed-step log/Copy/Ask
  agent actions shared by the install dialog, project bar and apps popover.
- `app/api/miniapp-cli-sdk/docs/route.ts`: serves the bundled SDK's authoritative
  self-contained HTML reference from the Cortex Next.js origin; Browser Home
  pins this stable route ahead of ordinary top-site history.
- `scripts/verify-miniapp-cli-sdk.ts` (Cortex integration: exact-tag pin, docs
  route, copy-assets, held-thread marker agreement with
  `lib/engines/codex-held-thread-peers.ts`; it also runs the SDK's own tests) and
  the SDK repository's `scripts/verify-live.mjs`: package/boundary anchors plus
  explicit real provider-CLI probes (the default command exercises Codex and
  any of the six IDs can be selected after its own CLI login is current;
  `verify:miniapp-cli-sdk:session-live` additionally proves provider transcript,
  Cortex catalog visibility for Codex/Claude and same-ID resume).
- `electron/installed-app-portable-storage.js`: app-UUID-scoped JSON store,
  revision conflict/bounds/tamper policy, atomic persistence and exact uninstall
  cleanup. `installed-app-preload.js` turns callback transactions into one
  sender-bound batch IPC without exposing Node or a storage path.
- `electron/installed-app-main.js`, `electron/installed-app-store.js` and
  `electron/installed-app-preload.js`: sender-bound hosted multi-window registry,
  v2-manifest HTML document resolution, stable-name reuse, main/child focus,
  bounded close/list and the Node-free `window.cortexApp.windows` bridge.
- `electron/installed-app-background-preload.js`: restricted hidden-page bridge
  containing only callback/batch portable storage, app identity and self-stop.
  `installed-app-main.js` owns one captured-HTML background page/app, exact-path
  reuse/replacement and final-visible-window cleanup.
- `lib/engines/installed-app-conversations.ts`: projects `appconv:` sessions into
  ordinary provider project/read APIs while refusing Cortex-side turns.
- `components/session-workspace/sessionPageUrls.ts`: keeps `appconv:` sessions
  on the ordinary Cortex-owned reader instead of provider rollout workers.
- `app/api/installed-apps/`: authenticated inspect/list/install/update/grant/
  uninstall, `[id]/runtime` trust/workspace preparation, icon-generation and
  shared-AG-UI adapter routes. The renderer never
  supplies storage roots or grants itself authority.
- `components/installed-apps/`: transcript/visualize install action, inspection
  dialog, fixed-motif icon preview, version target selection, native bridge
  adapter and Settings management panel; source identity comes from `ChatShell`
  context. `components/session-workspace/installedAppSource.ts` resolves the
  adopted or provider-identified canonical session candidate independently of
  voice, while `providerPersistence.ts` rejects HTTP-level settings failures and
  gates Meta default reconciliation on readiness. The Settings row exposes
  **Open conversation** only after a runtime conversation was persisted.
- `electron/installed-app-main.js`: custom-protocol windows, sender-bound IPC,
  unforgeable native **Save & Install** confirmation, deep links,
  partition lifecycle and native cleanup.
- `electron/installed-app-store.js`, `installed-app-launchers.js`,
  `installed-app-privileges.js`, `installed-app-preload.js`: snapshot serving /
  CSP, platform launchers/icons plus macOS LaunchServices/Spotlight readback,
  level-2/3 capabilities and the grant-shaped
  artifact bridge.
- `lib/installed-apps/detectors/powershell-authoring.ts`,
  `exec-command-literal.ts` and `exec-command-file-map.ts`: bounded static literal
  PowerShell authoring, path normalization and observed Codex constant-command /
  literal file-map template evidence; no evaluation or renderer trust.
- `scripts/test-cli-executable.mjs`: verifier-only native Windows executable
  launcher for CLI fixtures, retaining stdin/stdout/stderr and exact argv;
  POSIX fixtures keep their existing shebang scripts.
- `scripts/verify-installed-apps.ts`, `electron/installed-app-icon.test.js` and
  `electron/installed-app-notification.test.js`:
  seven-provider detector fixtures, legacy and recursive-project snapshot/path/
  hash/grant/vendor/CSP, portable-storage persistence/revision/bounds/symlink/
  preload callback transactions, captured-document multi-window reuse/focus/
  close/limit and main-name/path refusal, hidden-background start/reuse/status/
  stop/path refusal and final-visible-window cleanup,
  same-session versioning, direct-key rejection, AI-icon rendering,
  preload/deep-link/cleanup, native notification acknowledgement and Unicode
  launcher-name regression gates.
- `scripts/verify-installed-miniapp-foundation.ts`: simple-first/no-manifest,
  web/Electron/Tauri/ambiguous detection, bounded monorepo roots, manifest
  schema/path/adapter refusal, and the two runtime expansion triggers.
- `scripts/verify-installed-miniapp-native-source.ts`: native source hash and
  exclusion stability, authored/lock/version/main readiness, credential-file
  exclusion plus downloaded/symlink/size fail-closed fixtures.
- `scripts/verify-installed-miniapp-workspace.ts`: exact private copy, no-script
  execution, idempotent reuse, stale trust, source-race cleanup, symlinked-root
  refusal and Electron-main-owned default-Cancel confirmation.
- `scripts/verify-installed-miniapp-native-install.ts` and
  `electron/installed-app-native-runtime.test.js`: renderer-ID-only/default-
  Cancel authority, LaunchServices environment/Spotlight identity, atomic swap,
  promoted-receipt/record rollback, verified Open/repair and exact-owner
  unregister/uninstall.
- `scripts/verify-installed-miniapp-native-bridge.ts` and
  `electron/installed-app-native-broker.test.js`: memory-only token/socket
  ownership, unsafe endpoint refusal, exact runtime binding, fixed bootstrap,
  UUID profile, local-first same-store portable transactions, dead-lock recovery,
  same-title isolation, pending storage, sandbox top-frame IPC, LLM/app/focus
  calls, no raw renderer transport and offline fallback.
- `scripts/verify-installed-miniapp-native-storage-live.cjs`: explicit macOS
  build/sign/install/cold-launch proof that hosted seed 7 becomes offline native
  8 then 9 under one UUID store/profile, followed by unregister/full cleanup.
