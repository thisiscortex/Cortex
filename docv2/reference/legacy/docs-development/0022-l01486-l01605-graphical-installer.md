#### Graphical installer

Build on Windows with the .NET 8 SDK:

```powershell
pwsh ./build-installer.ps1 -ProductId w3i -Arch win-x64
pwsh ./scripts/verify-windows-installer.ps1 -LiveReleaseCheck
pwsh ./scripts/verify-windows-installer-native.ps1
```

The builder embeds reviewed `install.ps1`, `setup.ps1`, the selected profile and
their SHA-256 declaration without rewriting source. Outputs are
`dist-win/W3I Installer.exe` or the compatible `Cortex AI Installer.exe`, plus
an `.exe.build.json` receipt with exact source/output hashes and signing status.
The receipt records `releaseSelection: latest-complete-stable-windows` and the
product repository. No application release tag is embedded: the same executable
resolves the latest complete stable Windows release whenever Install runs.
The builder rejects PowerShell payload assignments to `CORTEX_VERSION` or
`CORTEX_LOCAL_DIR`, including custom `CORTEX_INSTALL_SCRIPT` inputs. The
graphical child clears inherited version/offline overrides and fixes the public
repository to its embedded profile; direct `install.ps1` invocations still allow
those overrides. Native fixtures inject stale version 160/offline/repository
values and prove they cannot reach the actual graphical child. Selection
fixtures prove a later complete release is observed without rebuilding.
The native child prepends Windows PowerShell 5's built-in module path, so a
PowerShell 7 launching environment cannot hide required cmdlets such as
`Get-FileHash`; the fixture executes that cmdlet inside the real child.
The manual Windows-installer workflow gates publication on the selection and
native child verifiers and fails immediately if either verifier or build fails.
Standalone completion records are written only after full installation succeeds.
The graphical child clears inherited `CORTEX_IN_APP_UPDATE` so it always records
standalone completion; the actual in-app installer retains its own worker result.
Installer fixtures qualify atomic replacement, malformed-version rejection and
temporary-file cleanup. Updater tests cover the old-160-log/new-installed-build
case, valid completion records, corrupt/mismatched/future records, preservation
of newer errors and active voice repairs, and unchanged macOS log semantics.
The mounted About fixture verifies current-version copy and real failure display.
Rebuild after any payload change; the launcher no longer fetches a mutable
remote bootstrap script. Existing `SIGN_*` credentials remain optional. Without
credentials the output is unsigned; publisher/reputation warnings and AV
detections remain possible.

Install consent explicitly authorizes process-only `RemoteSigned` for the
bundled local script. The launcher does not persist policy changes, disable
Defender, remove Internet-zone metadata or request elevation. The reviewed
local `setup.ps1` receives a child-process-only `ExecutionPolicy Bypass` so a
downloaded launcher cannot strand setup behind Mark-of-the-Web; Group Policy
still takes precedence. A blocked policy, arbitrary setup exception, or any
non-zero setup exit fails the install, suppresses the standalone success
receipt and launch, and restores the previous app payload (or removes a fresh
partial payload and its new shortcuts/notification identity). Failures preserve
diagnostics and never instruct the user to disable protection.
The installer removes the downloaded support manifest's duplicate root
`postinstall` hook before installing dependencies and runs the reviewed bundled
setup once. Dependency lifecycle hooks remain enabled. W3I's managed voice
runtime uses the W3I state directory, keeping Cortex's runtime separate.
Pocket's package probe uses the shared Windows argument encoder so Windows
PowerShell 5.1 preserves Python's quoted module names.

Release selection skips draft/prerelease, partial and macOS-only tags. App ZIP,
`support.tar.gz` and `install.ps1` must be uploaded with SHA-256 metadata. An
explicit tag must meet the same requirements. Both app/support archives must
match GitHub's size/SHA-256 before the existing app is stopped or replaced.
This checks integrity against the distribution repository, not trusted
publisher identity or a malware-free build. API/network/missing-metadata
failures stop clearly. Bun uses a version-pinned, verified native ZIP instead
of evaluating its web installer. Other provider bootstraps remain vendor-owned
scripts.

Pocket's pinned archive is checked before extraction. Its two published
AppleDouble metadata entries are allowlisted but only the model/tokenizer are
extracted; both model-file hashes remain mandatory. Extra/duplicate/missing
entries are refused.

Offline `CORTEX_LOCAL_DIR` runs require `installer-artifacts.json`, generated
with `scripts/write-installer-artifacts.ps1 -Directory <artifacts> -ProductId
cortex|w3i -Arch x64|arm64`. Windows CI and the local Cortex release driver
publish it. Online checks use GitHub's asset digests directly.

The hermetic verifier covers pagination, stable/complete releases, pinned-tag
failure and corrupt/truncated/missing/local artifacts. The native fixture uses
an unshown WPF object to verify consent gating, product config isolation, the
actual child `-File` path and corrupt embedded payload rejection. It also
arranges the real controls to check that Install/Cancel remain separate and
that opening/closing logs preserves the approval text and window height, and
that successful and failed child output/exit codes survive window closure in a
product-specific log. `scripts/verify-windows-installer-mcp.ps1` exercises
Windows PowerShell 5.1 and PowerShell 7 with a harmless failing Node fixture,
stderr on success, missing Node, spaced paths and restored error preference.
Fixtures do not install the real app.
The installer verifier also executes the extracted setup child against success
and non-zero fixtures, checks its process-only policy scope, and pins the
qualification point. It executes the production rollback helper against
disposable upgrade and fresh-install trees, proving restoration of the prior
app and removal of a partial app/shortcut. `verify:app-uninstall`,
`verify:uninstall`, and `verify:file-preview` run natively on Windows without a
WSL or `/bin/bash` dependency. The Windows uninstall fixture exercises both
Cortex and W3I through dry-run, KeepData, full Remove and an external-path
tamper refusal under separate disposable profile roots.
`scripts/verify-windows-installer-shortcut.ps1` stamps both product AUMIDs on a
harmless temporary link, preserves launch arguments, checks per-user display-name
registration, and rejects malformed IDs on both PowerShell hosts. The standard
installer verifier includes it.

Each consented Windows GUI run saves child stdout/stderr and the exit code in
`%LOCALAPPDATA%/Cortex/Installer/Logs/` or
`%LOCALAPPDATA%/W3I/Installer/Logs/`. Output includes the exact path; each file
is capped at 8 MiB and remains after temporary payload cleanup or window closure.
Show logs / Copy remains available if log creation/writing fails. Optional
computer-control self-test failure is a warning and does not qualify Computer
tools or suppress required app download/setup failures. Older installer EXEs
retain output only in memory: use Copy before closing, or run the installed
`scripts/computer-mcp/selftest.mjs` with Node and redirect stdout/stderr to a file
on the affected PC to obtain its startup diagnostics.

Before replacing the website EXE, record the static
scan, actual installation and first app launch with Defender enabled. A fixture
or file-scan pass alone does not prove the full install, clean-machine behavior
or SmartScreen reputation.

