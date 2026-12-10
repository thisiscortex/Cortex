# `cortex-app-artifact` fixture

Exercises the `artifact` strategy: a prebuilt download pinned by sha256 and exact
byte count.

`runtime-descriptor.json` is written by `scripts/verify-appstore-artifact-strategy.ts`
rather than committed, because the digests have to match a tar.gz the test builds
on the fly — a committed descriptor would pin bytes that only exist on whoever
generated them. The test then serves those bytes through an injected
`fetchArtifact` binding, so nothing reaches the network.

The archive carries `runtime/server.mjs`, which the managed service then really
runs: proving the strategy produced a working install, not just a verified
download.
