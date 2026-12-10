# CapForge extraction verification — 2026-09-28

Status: **private source repository established; Core product cutover and
installable release not done**. Work remained on Cortex `main`. Private
`thisiscortex/cortex-app-capforge` now has `main` at `4d03b6f`; the hosted
`thisiscortex` source-token mapping was pushed in `example-owner/thisiscortex`
commit `e13d052`, but Vercel marked that deployment **blocked**, so the live
endpoint has not yet reflected the mapping. The existing Cortex CapForge
installer, native host, subscription gate, jobs and models have not been
replaced.

## Context and current boundary

- Cortex's legacy CapForge r8 source boundary is 313 manifest-owned files,
  about 3.7 MiB on disk. The separate runtime descriptor represents about
  2.2 GB of downloads and 6.3 GB installed; moving only source saves none of
  those runtime bytes.
- The new staging tree preserves the exact frozen upstream and reviewed
  renderer overlay, derived backend, runtime descriptor, fixture hashes and
  third-party notices. `diff -qr` against Cortex's `addons/capforge` passed.
- A repeatable repository-owned build stages 245 frozen files plus 15 overlay
  operations, installs the pinned npm lock only in build scratch, and compares
  the built UI with the existing r8 renderer manifest. It produces a
  deterministic 282,283-byte archive, SHA-256
  `e796b63c87e9ce0187dd52dfb2b734e38164d3bb0e107b0263374baf0e3c2f18`.
  The four output files total 1,525,238 bytes; the temporary build dependency
  tree occupied about 471 MiB. This is build-pipeline evidence, not a current
  end-user install-time saving: Core still performs its offline renderer build.

## Verification rounds

| Round | Test | Result |
| --- | --- | --- |
| 1 | Core baseline `verify:capforge-source` including derived/overlay/fixture manifests and packaged-source policy | Pass |
| 2 | Core host/App Store baseline | Two pre-existing failures: the host test VM lacked the product-extension preload dependencies; Callbot `repair` reached install despite the documented unsupported action |
| 3 | Constrained fixes: test VM supplies a Cortex product stub; Callbot repair now returns `400 unsupported_action` before subscription/install. `verify:capforge-host` 15/15, `verify:capforge-appstore`, typecheck | Pass; CapForge runtime unchanged |
| 4 | Separate source tree byte comparison, manifest/fixture regeneration checks and independent 313-file verifier | Pass |
| 5 | Tamper matrix on a copied source tree: unexpected file, changed frozen README, symlink and extra directory | All rejected |
| 6 | Independent renderer stage and actual Node 22/npm lock/Vite build; output compared with pinned r8 manifest from the existing artifact release | Pass; 5 manifest entries, exact file hashes |
| 7 | Build a deterministic renderer archive twice from fresh scratch; archive bytes compare equal, metadata and all six tar members verified; appended data rejected | Pass |
| 8 | Core `verify:capforge-recovery`, `verify:capforge-provisioning`, `verify:capforge-appstore-renderer`, `verify:capforge-demo` | Pass; hermetic, no real media job |
| 9 | Computer use in the existing Electron dev app: App Store rendered CapForge as **Ready to install**, search isolated its card, and closing the store restored the previous Meta view | Pass; no install or user state mutation |
| 10 | Core installer verifier initially hit modern `tar` compression-ratio protection before its cancellation assertion: a 32 MiB repeated-byte fixture was itself a compression bomb. Replaced that fixture with random bytes and kept small malformed tar fixtures uncompressed; production archive limits were not changed. | `verify:capforge-installer` passed, including cancellation, path/link/type rejection and rollback cases |
| 11 | Pushed 339 reviewed source/fixture/build files to the empty private repo's first `main` ref, after index-only `npm run verify`; remote readback confirmed private visibility and commit identity | Pass; no installable manifest/release claimed |
| 12 | Read the hosted private-source mechanism, then verified a `capforge` → GitHub repository id `1392603517` mapping against the latest remote `thisiscortex` tree. Token tests require exactly `Contents: read`, and public `/api/listings` drops `repository_id`; signed registry and site build passed. | GitHub remote commit `e13d052` pushed; Vercel deployment blocked, live mapping still pending |
| 13 | Moved the generic artifact descriptor type and verified downloader/extractor ownership from `lib/capforge` to `lib/appstore/engine/`; old CapForge imports are compatibility exports. Typecheck, App Store strategy/engine/private-source auth, CapForge installer/provisioning and CUA Driver installer tests passed. | Pass; no installer/runtime behavior change intended |
| 14 | Rebuilt standalone Next from the moved source; the CapForge archive-worker bundle verifier found the runtime Node `tar` anchor across 28 bundle files, and the copy boundary retained all 313 manifest-owned CapForge assets. Rebuilt the unpacked Electron app, verified its development signature and packaged STT startup; CapForge packaging policy rejected leaked runtime/cache/secret paths and preserved the 313 exact assets. | Pass on this Mac; production native CapForge job is a separate gate |
| 15 | Pushed the neutral artifact ownership to Cortex `main` at `f2046439`. The committed index passed App Store artifact strategy, private artifact source auth, engine, CapForge installer and CUA Driver installer verifiers; remote readback matched. | Pass; user-owned memory/plan docs were not staged |
| 16 | Hosted mapping commit `e13d052` was built and verified against the latest `example-owner/thisiscortex` remote tree, preserving concurrent OpenStock files in the older local checkout. GitHub accepted a fast-forward to existing `main`, but Vercel immediately returned **Deployment was blocked** and the browser account could not open its project page. The live `/api/listings` still lacked CapForge. | Hosted source-token mapping is committed, not live. Vercel private-repo author/team access is the likely cause under its documented policy; an authorized owner must inspect/redeploy or grant project access |

The author-access diagnosis is an inference, not a confirmed project log:
[Vercel's private Git deployment policy](https://vercel.com/docs/git#deploying-private-git-repositories)
requires the commit author to have the relevant project/team access. The
current browser account saw **Not Found** at this deployment's dashboard URL.

## Gates still required before calling CapForge extracted

- Restore deployment access for `example-owner/thisiscortex` commit `e13d052`.
  Vercel blocked its deployment immediately; its project page was not visible
  to the current browser account. Hosted GitHub App access to the new private
  repository still requires a live authorized token proof before relying on it.
- Move artifact/installer ownership and the native shell/IPC/job lifecycle to
  a versioned app-owned contract. Current Core still copies all 313 files into
  standalone and bundles `electron/capforge-*`, `lib/capforge/*`, legacy App
  Store routes and MCP glue. No bundle-size reduction is claimed yet.
- Publish a pinned prebuilt renderer and Python/runtime component through an
  authorized signed private distribution, then change the installer to consume them
  without user-side npm/pip/build. The private source repository by itself is
  not an unauthenticated artifact endpoint.
- Prove real managed install/Open, long WhisperX job, playback seek, edit/export,
  window close/resume, update rollback and uninstall in an isolated profile;
  verify exact native signature and signed registry readback. The read-only
  App Store computer-use check and hermetic unit tests do not prove these.
