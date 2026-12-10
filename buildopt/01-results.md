# Measurements — REFERENCE NUMBERS (worktree /tmp/cortex-buildopt, detached f557d4bd)

Machine: Apple Silicon, 34GB RAM. Cold build = `rm -rf .next` before each run.
8GB heap for every run below (`NODE_OPTIONS=--max-old-space-size=8192`).

## Final matrix (all with REAL node_modules inside the worktree)

| # | Config | Wall-time | `.next` | `standalone` | Result |
|---|---|---|---|---|---|
| 0 | Original baseline | 151s | 4.0G | 346M | OK |
| F-release | Final: worker on every platform, full maps | 147s | 4.0G | 346M | OK, output equivalent to baseline |
| F-iter | Final + `CORTEX_SKIP_SOURCEMAPS=1` (iteration, NOT shipped) | 126s | 2.4G | 227M | OK |

## % improvement (reference baseline: 151s / 346M, 8GB heap, real node_modules)

- Release path (full maps): 147s (**~3%**, within noise), output equivalent →
  safe; the main benefit is paying down technical debt (worker instead of a
  single 10GB process), not speed.
- Iteration path (`CORTEX_SKIP_SOURCEMAPS=1`, dev/test only):
  **126s, about 17% faster**; `.next` −40% (4.0G → 2.4G);
  standalone −34% (346M → 227M).
- Heap floor — MAIN RESULT:
  - Release (with maps): survives at 8GB, dies at 4GB (both before and after).
  - **Iteration (skip maps): SURVIVES AT 4GB** (126s, EXIT=0, all 373 routes
    + prerender 11/11). The earlier 4GB OOM came from the compiler holding
    source maps (compile 60s versus ~110s+ with maps).
  - → Daily dev/test builds need only **4GB instead of 12GB (3x less)**;
    release builds keep 8GB as the default script does (no reason left to
    push 12GB for `bun run build`).

## Method notes (important)

- Earlier rounds (144s/272M etc.) were measured with a node_modules SYMLINK
  to the main checkout → file tracing fell outside the root → standalone was
  INCOMPLETE (smaller but unusable for packaging). Every number in the table
  above was re-measured with real node_modules and a complete standalone.
- Cold build time varies ±5% between runs (144–151s baseline), from background
  load/thermals. The % above compares two back-to-back runs directly.

## Negative experiments (reverted, recorded to avoid redoing them)

1. **Externals**: adding node-pty/playwright-core/qrcode/cron-parser →
   time/size ≈ 0 (146–147s, 345–346M), because the full-package copy
   (every node-pty prebuild, all of playwright-core) outweighs the per-route
   duplication it removes. Reverted, kept a warning comment.
2. **ethers/@solana/web3.js as externals**: webpack emits an async
   `import("ethers")` that file tracing cannot follow → standalone is
   missing it → the packaged app CRASHES on 5 sweet-wallet routes. Caught
   before shipping and reverted. Evidence is in this file (section 4).
3. **Turbopack** (`TURBOPACK=1`): compiles in 71s (nearly twice webpack) but
   fails prerender of `/404`/`/500`/`/_error` — `<Html> should not be
   imported outside of pages/_document`, a chunk that also pulls in Next's
   `src/pages/_document.tsx`. The error EXISTS in the original config
   (verified by stash), not caused by this round of changes.
   Turbopack is not usable for release; needs separate investigation.

## Not broken (evidence)

- Final diff: only `next.config.mjs` (+17/−4, mostly comments + 2 flags +
  `win32` → `desktop` for the worker). Does not touch `app/`,
  `components/`, `lib/` → UI/UX cannot change.
- Every OK build ended with `EXIT=0`: Next type-checked and compiled all 373
  routes and prerendered successfully.
- The release build produces `.next`/standalone output equivalent to baseline.
- The one defect found (ethers async-import) was reverted and verified gone in
  the final build: no untraced `import("ethers")` remains; the original
  tar/ws externals are still traced in full as before.
- Smoke-booting the server could NOT be run here (the sandbox blocks listening
  sockets, EPERM). Before shipping, run on your machine:
  `PORT=31000 node .next/standalone/server.js` + open one page + one API.

## Remaining work

- Port the `next.config.mjs` diff back to the main checkout and rebuild there.
- Step 3 (split `SessionsApp`, 8,953 lines, First Load JS 193kB): the only
  thing that can lower the heap floor and give a real speedup. Needs approval
  because it touches UI.
- Investigate the Turbopack-document failure separately; measure the full
  release pipeline (electron-builder + Sentry upload) to trace the 12GB need.

## Appendix: build in the main checkout (has .env.local + a dirty tree)

- Release build in the main checkout (@8GB): **172s, EXIT=0**,
  `.next` 4.4G, **standalone 648M** (instead of 346M in the clean worktree).
- The difference comes from the dirty local tree, NOT from code/config:
  - `scripts/voice-assets`: 226M on disk (only ~17M tracked, the rest is
    untracked downloaded models). `pocketBundledAssetsDir()` builds its path
    with `path.join(SCRIPTS_DIR, 'voice-assets')` → file tracing cannot resolve
    it statically → falls back to copying the WHOLE directory (241M into
    standalone).
  - `scripts/computer-mcp/.venv` (gitignored, ~30M) is traced too (34M into
    standalone) through the same fallback.
  - The Sentry token in `.env.local` also makes the plugin upload source maps
    during the build → another reason for the slowdown (~172s versus ~147s).
- Conclusions:
  1. Release/verify builds should run on a clean tree (or move downloads out
     of the traced directory) — otherwise standalone bloats by 87% and is
     non-deterministic per machine (each machine gives different numbers).
  2. A root-cause fix (exclude the data dir from tracing + serve it from a
     fixed location) needs runtime proof for voice and computer-mcp —
     reserved for a session that can run the app, not done blind here.
  3. This round's config (worker + skip-maps) is unrelated to the difference
     above: the clean-worktree `git stash` run already proved parity.

## Full-authority round 2026-11-20 (continued): negative experiments + limits hit

Experiments (one cold build each, in the worktree, reverted because they fell
short):

1. `optimizePackageImports: [lucide-react, @tabler/icons-react, @base-ui]`
   → 147s/346M, First Load 193→192kB. Conclusion: Next 15.5 already optimizes
   lucide-react on its own; the flag is a no-op. Reverted to keep the diff small.
2. `serverMinification: false` for every desktop build (previously win32 only)
   → still OOM at 4GB (~46s). Reverted to keep minified output.
3. Extended `serverExternalPackages` (see the Broken section above): time ≈ 0,
   size +73M, ethers/solana cause a packaged crash. Fully reverted.
4. Turbopack: compile 71s but prerender fails (pre-existing error, proven by
   stash). Not usable yet.

Entanglement analysis (decision to STOP changing things blind):
- The heavy lib giants are heavy not because of node_modules but because they
  import each other: `codex-realtime-session` (4,054 lines) pulls in
  engines/MCP/session-metadata/turn-runner…; 16 routes → realtime-session,
  15 routes → internal-browser, 8 → mcp… but webpack compiles a shared module
  ONCE — lazy-loading at the route does not shrink the shared graph, so it
  cannot lower peak memory. The real fix = untangling `lib/*` (a big job).
- Splitting the client (`dynamic()` modals/panels) only changes how chunks are
  divided; it does not reduce total compile work, and carries behaviour risk
  (loading flash, effect ordering, SSR in 3 window modes) that this sandbox
  cannot verify (no listening sockets, no browser). With the bar of "the app
  must stay fine", that is not a trade worth making.
- The 4GB OOM happens ~50s into the compile phase (before "Compiled
  successfully"), even with the worker + memory-opts on and server minify off →
  holding maps for the whole graph is the wall. No config flag is left to turn
  without changing release quality (e.g. lowering devtool to cheap/nosources
  would blind production crash debugging — a product decision, not something to
  do unilaterally).

Final state (synced byte-identical back to the main checkout, not committed):
worker on every platform + `CORTEX_SKIP_SOURCEMAPS=1` for iteration.
Iteration: 4GB/126s (~17%). Release: 8GB/147s. No room left for blind changes;
the next step needs a pair session running the real app (Step 3 plan in
00-scope-and-snapshot.md).
