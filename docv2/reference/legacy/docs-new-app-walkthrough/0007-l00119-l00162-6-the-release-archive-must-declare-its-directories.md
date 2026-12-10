## 6. The release archive must declare its directories

This is the one that only appears on a real download.

`build-release.mjs` listing individual files:

```js
const PACKAGE_PATHS = ['cortex-app.json', 'cortex/adapter.mjs', 'mcp/server.mjs'];
```

produces an archive with **no Directory entry** for `cortex/` or `mcp/`. Tar
creates them implicitly on extraction, and `inspectAndExtractArchive` then walks
the extracted tree rejecting anything the archive did not declare:

```
registry_archive_unsafe: The extracted package contains an unexpected filesystem entry.
```

List the **directories** instead, and have the build check its own output:

```js
const PACKAGE_PATHS = ['cortex-app.json', 'cortex', 'mcp', 'README.md', 'LICENSE'];
// then: read the archive back, assert every entry is a File or Directory,
// that the set matches EXPECTED_ENTRIES exactly, and that every entry's
// parent directory is itself an entry.
```

A hand-written `EXPECTED_ENTRIES` stops being maintainable the moment a package
ships a tree rather than a handful of files. Expand `PACKAGE_PATHS` on disk
instead and compare the archive against that — same assertion, no list to keep
in sync — and while you are walking the tree, refuse anything that is not a file
or directory there, where the message can name the path, rather than letting the
installer find it on a user's machine. Check the ceilings below in the same
pass, and print the numbers: a package that grows into one of them should say so
at build time.

Other archive rules the installer enforces: no symlinks or special files, no
duplicate paths, ≤2048 entries, ≤128MB extracted, and a root `cortex-app.json`.

Also keep the build deterministic (`portable: true, noMtime: true, prefix: ''`)
and verify it — two consecutive builds must produce the same SHA-256. `prefix`
must be empty: the engine unpacks the archive **as** the package directory, so a
`cortex-app-<id>/` top level buries the manifest one level too deep.

