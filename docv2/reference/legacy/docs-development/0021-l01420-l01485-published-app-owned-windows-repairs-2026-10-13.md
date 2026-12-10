#### Published app-owned Windows repairs (2026-10-13)

The earlier pending owner-release steps are now complete for Meetily 0.1.5
(`thisiscortex/cortex-app-meetily`, `c015ac94`), MarkItDown 0.1.2
(`thisiscortex/cortex-markitdown`, `c8d4c5c1`) and Video Use 0.2.2
(`thisiscortex/cortex-app-video-use`, `4b073e37`). Each existing owner `main`
was updated without creating or switching a local Git branch/worktree. All
published archive file blobs match their exact source commits; uploaded sizes
and GitHub SHA-256 digests also match. Video Use was packaged from a plain
committed-file input tree, excluding test-generated Python bytecode.

The real production signed registry, using its built-in unchanged trust key
and the normal hosted subscribed source-token path, resolved all three new
versions and exact published archive hashes:

| App | Archive bytes | SHA-256 | MCP tools |
| --- | --- | --- | --- |
| Meetily 0.1.5 | 102398 | 14f81d7adc8bd60f35f38d94c26b1a2027705ac99757b44c3585f49a39282703 | 10 |
| MarkItDown 0.1.2 | 63282 | 803ca6850fd3754af828aa3ced514e20f5a63fccdd6b09e1d5294c4cf0e4b053 | 2 |
| Video Use 0.2.2 | 60524 | 1d3fa4321d934df4add3e836f2356b0847151fc2d887ce6d0fac15fce80c208c | 9 |

Windows install/managed health, MCP status/tools, skill registration and
uninstall all passed with `registry` receipts in isolated app/data/provider/model
roots. Their test services and MCP processes exited, and registrations were
withdrawn. Owner suites and the exact archive/test-key registry ladder passed
before publication. Meetily's suite passed 147 tests plus six MCP checks;
MarkItDown exercised real document formats, archive upgrades, signature rejection
and conversion cancellation/removal. Video Use passed Python, SDK MCP and
Settings checks, with the POSIX file-mode test skipped on Windows. That skip
does not qualify Windows ACLs. No account credentials or API keys were supplied
for real transcription, microphone recording or provider turns.

Additional Meetily Windows repairs preserve atomic file durability and use
bounded replacement-lock retries, Windows-safe transcript revision directories,
proper root/export containment and MCP endpoint validation. MarkItDown's new
release retains its pre-existing unreleased 0.1.1 parser/process hardening.
Video Use preserves literal npm/npx arguments and sets both Python UTF-8 modes
on Windows. Function contracts were compared with each owner's pre-change
`main`; macOS branches, platform restrictions and native tiers remain unchanged.
Physical macOS verification was unavailable. Meetily R0 remains native-free;
R1 native recording is still restricted to its existing macOS artifact.
The installed older packaged Cortex is not qualified by these source-host
checks; Windows shared installer fixes are in Cortex `b9b86666` and need to be
included in the next packaged Cortex release.

The existing 38-entry hosted signed registry was not edited or re-signed.
Display version hints and a maintained release note were pushed to the store
repo `example-owner/thisiscortex` in `6cd2530d`. Its signed registry/route checks
and Next production build/typecheck passed. Its source-token verifier passed
the authorization cases, then hit the existing unrelated Superpowers icon-path
assertion: the original catalog uses `/appstore/icons/superpowers.png`, while
the test expects `/assets/superpowers.png`. No gate was weakened. The external
store is absent from the local GitNexus index; exact catalog comparison proves
only the three version hints changed. The existing Builder, CRM and Core
GitNexus limitations documented above remain unrelated to these owner passes.

Vercel initially reported `Deployment was blocked` for the store commit; the
user chose manual deployment. Subsequent production `/api/listings` readback
confirmed Meetily 0.1.5, MarkItDown 0.1.2 and Video Use 0.2.2 display hints.
Live package installs had already passed through the new stable tracks.
Computer Use window inventory and process readback found no remaining owner-test
app window or test process. Detailed source, archive, release and production
install results are under ignored
`.cortex-run/appstore-owner-release-20261013/`. Frozen original patch hashes in
`release/appstore-windows-fixes/patchset.json` remain unchanged.

