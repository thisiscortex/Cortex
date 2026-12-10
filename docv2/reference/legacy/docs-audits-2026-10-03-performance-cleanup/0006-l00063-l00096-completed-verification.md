## Completed verification

Baseline standalone build passed with Node 22.23.2 in 457,931.465417 ms
(includes the one-second diagnostic observation; not a clean A/B build-speed
measurement). The dependency patch passed standalone build in 461,047.093042 ms.
The difference is +3,115.627625 ms (+0.6804%); one build each with unequal cache
history does not establish a speed regression or improvement. Baseline manifests,
locks and temporary logs: `/private/tmp/cortex-perf-20261003`. Source cleanup
started only after all dependency-boundary gates passed.

Baseline typecheck passed (4,322.458 ms). Dependency locks, launcher (13 pass,
one platform skip), updater and support archive/installer recovery tests passed.
The first Bash fixture invocation was sandbox-denied at `/dev/fd`; running the
same isolated fixture outside the sandbox passed. The first diagnostic build
was interrupted by an incompatible inspector-close expression and is excluded
from performance evidence. The subsequent baseline passed. The temporary
inspector was subsequently closed through Node 22's synchronous builtin API.

The build CPU profile shows glob traversal/lstat/GC. A one-second observation
found broad `**/*/runtime/**/*`, `**/*.json`, `**/*.jsonl` and external Windows
path globs inside the checkout. Next 15.5.21 constructs its webpack trace plugin
with an empty `traceIgnores`; output trace exclusions are applied later. This is
a high-priority investigation, not authorization to disable tracing or remove
packaged assets. No tracing settings have changed.

Post-change lock parity, launcher, updater, support/installer recovery, asset-copy
policy and typecheck passed. Tailwind CLI rebuilt the existing 40,765-byte OpenBot
CSS byte-for-byte (SHA-256
`faedee99b40fdad044adf5a568f891deac8d6c607d67d8ae7456c2d1de26f62d`).
Bun leaves the four extraneous package directories in the existing checkout's
module tree; the measured savings apply to fresh frozen dependency trees, not
in-place reclamation. Support/archive size is not expected to improve materially:
the previous runtime-only manifest already excluded these build/launcher tools.

