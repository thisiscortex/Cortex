### Builder Mini App host-platform verification — 2026-12-07

On Windows x64, `main` at `6ff6b38c3a3e5ac7aa16bc99a1b6dbc2778f3598`
plus the uncommitted fixes, Mini App Builder now selects the server-owned host
platform. Windows uses the local `dist:win` recipe, x64 EXE and PowerShell
installer; macOS keeps its DMG architectures, signing/notarization and optional
Windows cloud build. Windows rejects Mac signing/store options. The platform
is available before source selection, avoiding an initial Mac-only description.
This is shared production code, with no QA-only packaging behavior.

Acceptance preceded fixture changes. Computer Use opened the installed Builder
inside a normally launched, unsigned production-profile Cortex package with an
isolated home/state directory. Both New mini app and the disposable Counter
showed Windows copy; release controls showed local EXE and no Mac controls.
All 17 real preflight checks passed. A real Codex turn called Mini App get/check
and confirmed the Windows target without publishing. The actual managed NSIS
recipe and trusted split Bash build driver completed, then the Windows app
passed package/PE and launch/content smoke inside an Electron utility process.
The external-ASAR raw filesystem and Windows profile cleanup fixes were checked
in that packaged context. The generated EXE is unsigned; its installer was not
executed. Builder Pass was inactive, so upload/publication remains untested.

The final standalone production build/typecheck and Windows unpacked,
transcript-worker and bundle-budget gates passed. Builder Mini App packaging,
release recovery, MCP, actions/usage, develop-run and branded dev verifiers
passed. Twelve Mac recipe combinations matched HEAD exactly, and all ten
existing Mac packager/build-output/setup tests passed; physical macOS execution
was unavailable. Physical Tauri packaging remains blocked by absent Rust/Cargo.
At that checkpoint, broader Builder fixtures failed on Windows: App Store
backing evidence, Windows/macOS cloud asset-copy fixtures, POSIX submission
permissions, and branding URL-to-path conversion. The fixture-portability
follow-up below repairs those five gates; actual publication remains untested.

jq 1.8.1 was checksum-verified and installed under the user's release-tools
directory, with only user PATH updated; machine PATH was preserved. The QA app
was closed after testing. Source branch/HEAD and existing unrelated edits were
preserved; no commit, tag, release or publication was performed. Logs, command
receipts, red/green screenshots and limitations are recorded in
`%LOCALAPPDATA%/CortexQA/Builder-20261207/builder-platform-fix/QA-REPORT.md`.

