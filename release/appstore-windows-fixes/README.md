# Windows App Store owner fixes

These patches repair Windows installation in three app-owned packages. They
preserve the existing macOS branches and do not change platform eligibility.
They belong in the listed owner repositories, not in Cortex's signed package
cache or installed `current/` trees.

| App | Tested source version | Fix |
| --- | --- | --- |
| Meetily | 0.1.4 | Retain file fsync and atomic rename on Windows; perform directory fsync only on the existing supported platforms. |
| MarkItDown | 0.1.0 | Use UTF-8 Python pipe output on Windows during installation and worker execution. |
| Video Use | 0.2.1 | Resolve npm/npx to their Node entry points without a shell, trim Windows `where` output, and use UTF-8 Python output on Windows. |

`patchset.json` records the original package archive, exact before/after file
hashes, patch hashes and canonical owner repositories. The new Video Use helper
is included in its existing packaged `cortex/` directory. No app version is
bumped by these patches; the owner must choose a fresh release version and
keep `package.json` and `cortex-app.json` aligned.

Verify the delivery against an original package cache without modifying it:

```powershell
node scripts/verify-appstore-windows-owner-patches.cjs --packages-root C:/Users/me/.cortex-ai-sessions/appstore-registry/packages
```

The verifier copies only the affected files to an owned temporary directory,
checks and applies each patch there, checks the resulting hashes and parses the
JavaScript. It does not alter the cache, repository index, installed apps or
branches. A changed original file must be reviewed rather than accepted by
weakening the recorded hash.

Apply each patch to its owner source after checking the preimages. Follow
`docs/NEW_APP_WALKTHROUGH.md` for the fresh-version package, real engine install,
health, uninstall, archive and signed-registry release ladder. These patches
already passed Windows local-source installation, managed health and cleanup,
then archive download, signature/hash verification, installation and uninstall
through an isolated registry signed by an ephemeral test key. macOS
function-contract comparisons also passed. They do not certify physical macOS
operation. The frozen patches describe the original repair inputs; the owner
releases below include the reviewed fixes against each repository's newer
existing `main`.

On 2026-10-13 the owner sources were committed and published:

| App | Published version | Owner source commit |
| --- | --- | --- |
| [Meetily](https://github.com/thisiscortex/cortex-app-meetily/releases/tag/v0.1.5) | 0.1.5 | c015ac94b585bb177d3abb4ca9c6f7ae8a46eec1 |
| [MarkItDown](https://github.com/thisiscortex/cortex-markitdown/releases/tag/v0.1.2) | 0.1.2 | c8d4c5c174bfb40da8b0b912d89f0c2f97c2f303 |
| [Video Use](https://github.com/thisiscortex/cortex-app-video-use/releases/tag/v0.2.2) | 0.2.2 | 4b073e373d5e5afd309974ef64a4ba7104afb959 |

The unchanged production signed registry already authorizes these repositories'
stable release tracks. Real subscribed production resolution returned the exact
published archive hashes, followed by Windows install/health, MCP status/tools,
skill registration and uninstall passes for all three. macOS function contracts
match each owner's pre-change `main`; physical macOS remains untested.
MarkItDown also includes the previously unreleased 0.1.1 hardening already in
its owner's current source. Shared Windows installer proof uses Cortex
`b9b86666`; older packaged Cortex builds need that shared repair as well.

The hosted display-version hints were pushed to `example-owner/thisiscortex` in
`6cd2530d`. Vercel initially reported `Deployment was blocked`, and the user
chose manual deployment. Subsequent production listing readback confirmed all
three new version hints. Production package installation resolves the new
releases independently of those hints. The maintained release evidence and
verification limits are in `docv2/verification/README.md`.
