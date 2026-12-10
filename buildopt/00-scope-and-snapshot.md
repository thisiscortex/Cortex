# Build optimize — scope, snapshot, test plan

## 0. Ground rules (as requested)

1. Every change is made in this worktree (`/tmp/cortex-buildopt`, detached HEAD),
   never in the main checkout `<repo-root>`.
2. Each step: scope the affected files → implement → test → measure.
3. No broken features/UI/UX: Steps 1+2 are config-only and change no UI.
   The `SessionsApp` split (changes runtime UI) is kept separate and needs
   approval before it is done.
4. Numbers: each build records wall-time, heap setting, `.next` size and
   `.next/standalone` size. % = (baseline − after) / baseline.

## 1. Baseline snapshot (no code changed)

- HEAD: `f557d4bd` (w3i-main), detached, `git status` clean
  (except the `node_modules` symlink to the main checkout, not committed).
- Size: 373 API routes, 823 component files, 997 lib files,
  3,185 TS/JS files in total under app/components/lib/electron/scripts.
- `SessionsApp.tsx` 8,953 lines (`'use client'`), `ChatComposer` 3,373,
  `InternalBrowser` 3,020, `globals.css` 21,835 lines.
- `.next` 691M, `.next/standalone` 415M, `node_modules` 2.3G.
- `next` 15.5.21, webpack (default, no Turbopack).
- `scripts/next-clean-env.cjs` forces `NODE_OPTIONS --max-old-space-size=8192`.

## 2. Steps

### Step 0 — Baseline (running)

Run the unmodified `bun run build` with a 12GB heap to get the original
wall-time. No code change. Output: `buildopt/00-baseline-result.md`.

### Step 1 — Config-only: worker + externals + sourcemap (next)

Expected scope:
- `next.config.mjs` (enable `webpackBuildWorker` and `webpackMemoryOptimizations`
  on every platform; extend `serverExternalPackages`).
- `scripts/next-clean-env.cjs` (keep the 8GB default, do not force higher).
- Does not touch `app/`, `components/`, `lib/` → no UI/UX change.

Tests after implementing:
- `bunx tsc --noEmit` (or scoped if the full run takes too long).
- `bun run build` succeeds at an 8GB heap (goal: drop the need for 12GB).
- Smoke: boot `node .next/standalone/server.js` + 1 request to `/`
  + 1 sample API route. Compare `.next/standalone` size.

### Step 2 — Trace excludes: stop leaks into standalone

Expected scope:
- `scripts/next-output-file-tracing-policy.cjs`
  + `electron/standalone-state-policy.js`
  (exclude `ios-simulator/**`, `scripts/**`, `voice-assets` from tracing
  for webpack too; today it is excluded only for turbopack).
- Re-measure `.next/standalone` size. Same smoke test as Step 1.

### Step 3 — Split the client monolith (NOT done, needs approval)

`SessionsApp` at 8,953 lines → `next/dynamic` per panel.
This changes runtime UI, so it needs full regression (2 themes, streaming,
composer, browser). Kept separate until Steps 1+2 have numbers.

## 3. Measurement matrix

| Build | Allowed heap | Wall-time | `.next` | `standalone` | Result |
|---|---|---|---|---|---|
| Baseline (Step 0) | 12GB | measuring | 691M | 415M | running |
| Step 1 | 8GB | TBD | TBD | TBD | not run |
| Step 1 | 12GB | TBD | TBD | TBD | not run |
| Step 2 | 8GB | TBD | TBD | TBD | not run |
