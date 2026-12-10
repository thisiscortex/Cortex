### Installer support verification

Both release workflows invoke `bun run verify:support-bundle` and
`node scripts/build-support-bundle.mjs support.tar.gz`. The builder stages
tracked inputs and required generated transcript artifacts, reuses
`electron/copy-assets-policy.js` for script exclusions (including Pocket
weights), generates the minimal Core manifest/normalized Bun lock, and bundles
`scripts/migrate-legacy-voice.ts` plus its domain module into the Node-only
`scripts/migrate-legacy-voice-runtime.mjs` used by both platform installers.
MCP
entrypoint discovery requires an actual `server.mjs`; UI-only harness folders
with an `-mcp` suffix are not runtime servers. The
verifier extracts an actual temporary archive, checks required files and
exclusions, enforces `SUPPORT_BUNDLE_BUDGET_BYTES` (20 MiB; the runtime Jarvis
clone prevents a 5 MB archive), and exercises only extracted installer download
and setup-dependency blocks in temporary directories. It never runs setup or
the installer as a whole. macOS downloads app/support concurrently through the
existing `dl` function and waits for both transfers before extraction or failure.

For an isolated dependency proof, build with a temporary stage path as the
second argument, install there with `bun install --production --frozen-lockfile`,
then run `node scripts/verify-support-bundle.mjs --runtime-root <stage>`.
This syntax/resolution check does not start bots, MCP servers or native input
hooks. Core support contains no messenger/browser dependencies. Compare
`du -sk <stage>/node_modules` with the baseline. The shared support verifier now
also exercises staged upgrade, reclamation, failed-install preservation,
interrupted activation/stale-stage recovery and lock/symlink/source guards.
Existing Python/browser caches are
preserved. Release stages strip declaration files, JS/CSS source maps and the
known fluent-ffmpeg coverage report, then validate imports again before swapping;
this leaves runtime code/data/licenses intact but removes TypeScript-source stack
locations for dependencies whose maps are stripped. Source checkouts retain all
development files. Clean install,
upgrade/config preservation, Chromium/WhatsApp login, computer-control native
loading and Windows packaging remain real-machine release checks.

`bun run verify:session-memory-streaming` checks exact JSON bytes, UTF-8/escape
seams, giant fields, cache boundaries, descriptor-source/full-parser equivalence
and stream cancellation. The existing native worker-host verifier additionally
checks idle retirement/restart, including a cancelled navigation and queued job.
Measure legacy full GETs and the mounted page path separately. Include
the live child process when reporting working-set peaks; a settled parent alone
does not measure peak concurrent memory. Warm hits must retain their latency and
conditional requests must avoid source bytes/normalization.

