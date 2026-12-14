# Verification contract

## Acceptance order

For user-facing UI, provider turns, App Store/Mini Apps, Builder, Electron or
native changes:

1. implement against the actual owner;
2. launch the real Cortex development or packaged app through its normal entry;
3. use the visible UI and a disposable project/session;
4. for agent behavior, run the natural-language case with a real provider;
5. inspect visible transcript/tool/artifact plus disk/process/persisted state;
6. fix discrepancies;
7. only then encode the observed shape in a focused verifier and wider matrix.

A fixture-only pass cannot qualify runtime behavior. If real provider/UI/native
access is unavailable, report the gate as unproven or blocked.

## Documentation checks

```sh
node scripts/migrate-docs-v2-reference.mjs
node scripts/docs-v2-code-audit.mjs
node scripts/docs-v2-audit.mjs
node scripts/verify-docs-v2.mjs
```

The audits regenerate every-file/every-route/code-owner evidence and the
lossless legacy split. The verifier checks hashes, route/code ownership, local
links, the 250-line hand-written limit and all provider backend rows.

The latest attempted package-script matrix and failure classes are generated at
[`generated/latest-results.md`](generated/latest-results.md). Regenerate it with
`bun run docs:v2:verification-report` after a full matrix or focused reruns.
The human-readable qualification snapshot is [`status.md`](status.md); every
non-passing class has an action in [`fix-plan.md`](fix-plan.md).

Observed runtime incidents that need evidence beyond the package matrix live in
`incidents/`; currently tracked:

- [`incidents/electron-dev-epipe.md`](incidents/electron-dev-epipe.md)

## Third-party licenses

`bun run verify:third-party-licenses` is one flow in two phases.

1. **Cortex source** — `third_party/LICENSES.json` registers every vendored
   upstream; its license file must exist, match its sha256 and name the author.
   Stray LICENSE/NOTICE/UPSTREAM files and manifest pins of unregistered repos
   fail. Offline: `--source-only`.
2. **Store listings** — fetches `thisiscortex.com/api/listings`, maps each app to
   its package repo via the signed registry and inspects the latest release
   through the GitHub API: vendored dirs need a license, git-pin/npm-pin
   upstreams need a detectable license, and every license/notice blob sha is
   locked in `third_party/APP_LICENSES.lock.json` (removal or edit fails, a new
   upstream must be reviewed). Run `--update-lock` only after reviewing a
   legitimate change. It needs `GITHUB_TOKEN`/`gh auth login` with read access to
   the thisiscortex org; `--app <id>` checks one listing, `--live` compares
   source SPDX ids with GitHub.

`.github/workflows/third-party-licenses.yml` runs phase 1 on every push/PR and
the full flow weekly (secret `THISCORTEX_READ_TOKEN`).

## Proportional verification

- Docs-only: audit + v2 verifier; validate every source path used for a factual
  claim.
- Provider context: [`provider-context.md`](provider-context.md).
- TypeScript contract: focused verifier + `bunx tsc --noEmit`.
- Electron JavaScript: `node --check` every touched file plus native smoke.
- Bundling/packaging: build and inspect the served/packaged artifact.
- Release: follow `docs/RELEASE.md` and mandatory preflight before long work.

## Evidence labels

Use precise labels in handoff:

- **static** — source/path inspection;
- **fixture** — deterministic local harness;
- **dev runtime** — real development app/provider;
- **packaged** — built app artifact;
- **physical platform** — real OS/device/hardware;
- **external service** — authenticated provider/registry/deployment readback.

One label never substitutes for another.
