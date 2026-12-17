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

Not verified from this repository. The private `thisiscortex/license-guard`
repository checks, daily, that vendored sources in this tree and every store
app's latest release keep their upstream licenses (see its README). It checks
out this repository read-only; paths of vendored sources are registered there.

## Proportional verification

- Docs-only: audit + v2 verifier; validate every source path used for a factual
  claim.
- Provider context: [`provider-context.md`](provider-context.md).
- TypeScript contract: focused verifier + `bunx tsc --noEmit`.
  Bun-only test imports may use a line-scoped suppression for `bun:test` to
  keep Bun runtime declarations out of the Node/Electron type environment.
  Run those tests with `bun test`.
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
