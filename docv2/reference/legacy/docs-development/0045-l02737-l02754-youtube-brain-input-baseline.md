## YouTube Brain input baseline

Before the approved progressive video-input change, run
`node scripts/run-brain-youtube-baseline.cjs --out plans/brain-youtube-video-input/baseline-2026-11-16`
once. Each unit group runs in an isolated Bun process; the mounted Manager unit
group uses disposable hidden Electron and forbids network. The runner records
JUnit, per-case UI results, stdout/stderr and source/test hashes, and refuses an
existing snapshot directory. A known UI twenty-video guard failure is retained
as a real baseline failure. After implementation use a fresh output directory,
compare stable case IDs/hashes, and document intentional limitation-test edits;
never overwrite the original baseline. See that plan for the affected scope.

After implementing Option2, run the same YouTube baseline runner into a new
`after-implementation-*` directory. It now includes the video API/MCP unit suite
and hashes the resolver/pane/state helper. Preserve the original baseline folder.
The previously pending cases are executable assertions; the UI cap20 test now
requires the twenty-first unchecked candidate to remain disabled.

