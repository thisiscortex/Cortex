### Windows local Electron packaging check — 2026-12-07 (acceptance pending)

The Windows x64 native Mini App path now packages an `.exe` and runtime tree;
macOS retains its existing `.app`/ad-hoc-signing path. External Windows disk
operations use Electron's `original-fs`, while bundled host bridge/bootstrap
reads remain ASAR-aware. This is required in production packages: a real
Electron-main probe reproduced `Invalid package ...default_app.asar` with the
virtual filesystem on a long external runtime path, then copied all 110835
archive bytes and the 10804-byte bundled bridge using the separated filesystems.
The runtime manifest recognizes `original-fs` as an Electron builtin, retaining
all other package/dynamic-import review gates. No QA-only runtime branch exists.

Two standalone builds/typechecks passed. The unmodified production Cortex
profile (`Cortex`, `com.local.cortex`, userData `Cortex`) and the isolated QA
profile both passed Windows unpacked smoke, transcript-worker and bundle-budget
checks. The production-profile packaging config changes only its output folder;
both packages are unsigned local verification outputs, not published releases.
The existing Mac packager/build-output/setup fixtures passed 10/10; physical
macOS execution has not been performed on this Windows machine.

Computer Use confirmed the Copy log repair and frozen dependencies/official
Windows runtime preparation. The user manually reproduced the archive failure
on a real provider-authored disposable Counter, then installed/opened it after
the repair. Computer Use observed its separate native window, clicked +1 to
reach Count=1 and closed it; its process exited. This does not establish the
complete native install/update/uninstall matrix or an NSIS installation PASS.
Existing runtime/dependency/Mac process-reader fixtures still need their Windows
alias/platform expectations updated after acceptance. Bare `verify:installed-apps`
currently needs PNG/WebP/SVG file loaders (the unchanged assertions pass with
them); `verify:windows` stops at missing jq in the Builder release-driver test.
Neither is an aggregate PASS. Evidence and exact logs are under
`%LOCALAPPDATA%/CortexQA/Builder-20261207/windows-native-fix/QA-REPORT.md`.

