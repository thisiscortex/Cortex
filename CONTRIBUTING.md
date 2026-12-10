# Contributing to Cortex

The project is a desktop system, not only a Next.js page. A change can cross the
renderer, route server, Electron main process, local CLI providers, filesystem
state, and packaged assets. Start with `AGENTS.md`, which routes each task to the
right maintained docs and implementation files.

## Change workflow

1. Check `git status --short` and preserve unrelated or untracked user work.
2. Read `docv2/README.md`, then the task-specific documents named in
   `AGENTS.md`.
3. Trace the full call path before editing: user action, renderer state, HTTP or
   IPC boundary, backing library, external process or persisted state, and the
   readback/reconciliation path.
4. Make the smallest coherent change. Cross-cutting protocols should remain
   symmetric for new and existing sessions unless the product intentionally
   distinguishes them.
5. Verify in proportion to risk. Use focused scripts first, then typecheck and
   build for shared contracts or packaging changes.
6. Update maintained documentation in the same commit/patch.

## Required documentation check

Documentation is a deliverable, not an optional follow-up. Code changes must
keep these files synchronized:

| Change | Required documentation review |
| --- | --- |
| User-visible behavior, support matrix, limitation, or new feature | `docv2/features/README.md` |
| Provider transport, auth, storage, transcript parsing, goal, steering, or tool support | `docv2/providers/README.md` |
| Architecture, ownership boundary, process, port, or packaged/dev difference | `docv2/architecture/README.md` |
| HTTP route, request/response, NDJSON event, Electron IPC, or bridge action | `docv2/features/system/api-routes.md` |
| New/moved/removed module or change in feature ownership | `docv2/source/README.md` and possibly `AGENTS.md` |
| Persistent file, credential, cache, directory, or migration | `docv2/architecture/state-ownership.md` and `.gitignore` |
| External request, account identifier, tracking/registration trigger, hosted destination, or privacy/consent behavior | `docv2/architecture/state-ownership.md`, `docv2/features/system/api-routes.md`, and `docv2/features/README.md` |
| Theme token, mode persistence, font scale, terminal palette, responsive rule, or motion | `docv2/features/system/theme-and-layout.md` |
| Setup, command, dependency, verification, packaging, signing, or release process | `docv2/verification/README.md` and, when appropriate, `README.md` |

Implementation plans in `plans/` may be updated for design history, but they do
not replace updates to the maintained `docv2/` owner files.

In a pull request or handoff, include one of:

- `Docs: updated <files>`; or
- `Docs: no impact — <specific reason>`.

“Internal change” is not a sufficient reason if a documented file path,
contract, state format, verification step, or limitation changed.

## Coding and state safety

- Keep the existing TypeScript strictness. Shared shapes belong in `lib/types.ts`
  or the owning domain's types file.
- Prefer the `Engine` abstraction for behavior shared by local providers. Keep
  provider-specific transcript and process details inside the provider adapter.
- Validate all route inputs and maintain useful HTTP status codes or in-band
  stream errors after headers have been sent.
- Do not log prompts, replies, tokens, cookies, API keys, wallet secrets, or
  other private payloads merely to simplify debugging.
- Do not commit runtime state, local auth, transcripts, recordings, caches,
  generated vault notes, build output, or installer artifacts unless the change
  explicitly updates a tracked release fixture. See `docv2/architecture/state-ownership.md`.
- Preserve existing user changes in a dirty worktree. Never use destructive Git
  cleanup to make verification convenient.
- Shell out with argv-based APIs where possible. Treat paths, URLs, provider
  output, extension manifests, and remote catalog data as untrusted inputs.
- A feature that requires Electron must detect the bridge and show a clear
  fallback/error in web-only development.
- Name state and network ownership explicitly: `settings.json`, renderer
  `localStorage`, Electron `userData`, the extension root, imported user
  projects, and hosted services have different migration/privacy semantics.

## Verification

The common baseline is:

```bash
bunx tsc --noEmit
git diff --check
```

Run `bun run build` for route, rendering, import, configuration, or shared-type
changes. Use the focused checks in `docv2/verification/README.md` for steering, system
prompts, conversation imports, error fixing, the macro HUD, and node-pty.

For Electron-native behavior, syntax/type checks are necessary but not enough.
Launch the relevant runtime and test the real IPC/bridge path. Packaging,
browser, native permission, extension, signing, and installer work should be
tested in an unpacked or packaged app as appropriate.

## Definition of done

A change is complete when:

- the requested behavior works on the intended runtime(s);
- failure, cancellation, auth-required, and empty/loading states remain sane;
- focused checks and the appropriate shared checks pass;
- no unrelated state or user work was modified;
- maintained docs and the `AGENTS.md` routing map still match the code; and
- the handoff identifies verification performed and any unverified platform or
  provider-specific risk.
