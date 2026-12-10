### Call Assistant add-on

The Store add-on provisions the reviewed call dependencies and applies a narrow
platform-specific access grant. On Windows, setup downloads only the two pinned
official VB-Audio archives, verifies their SHA-256 and Authenticode signatures,
and runs the exact `voicemeeterprosetup.exe` and `VBCABLE_Setup_x64.exe` files
with Windows elevation; the user does not select installer files. The Windows VoiceMeeter/Phone Link
route remains development-only and packaged Windows stays fail-closed. Existing
dependencies are reused, missing dependencies are installed, and a vendor
nonzero exit is accepted only when the expected artifact is present afterward;
the final probe must find both dependencies before the product is marked
installed. In a
packaged macOS build, automatic Phone dialing uses the established production
adapter/doctor and per-call native readiness checks; a production flag alone
must not reject a ready route. Do not use successful Homebrew, vendor install,
guard, restart, or UI checks as physical-call evidence.

If setup repeatedly reports **VB-CABLE missing** after the verified vendor
installer returns, check the detection layout before reinstalling shared audio
drivers. The pinned Pack45 `vbMmeCable64_win10.inf` uses DIRID 13: Windows 10/11
keeps `vbaudio_cable64_win10.sys` (or the ARM64 variant) in its exact package
directory under `System32/DriverStore/FileRepository`. Legacy installs use
`System32/drivers/vbaudio_cable64_win7.sys`. Both the server inventory and
PowerShell pre/post-install checks recognize these layouts. The modern package
must also contain its exact INF and catalog; other VB-Audio products and linked
or incomplete packages do not satisfy it. File presence also requires the exact
present `VBAudioVACWDM` MEDIA device, signed VB-Audio/OEM INF binding and
`VBAudioVACMME` service pointing at that driver. The installer's `-ProbeOnly`
switch is the shared read-only server probe. A legacy SYS/stopped orphaned
service or a staged package without a device is missing, rather than already
installed. Registered/provisioned and normally running driver states are
distinct; failed OS inventory blocks setup. A missing dependency after those
checks remains an installation error. Reboot Windows after a driver install,
as directed by the [vendor](https://vb-audio.com/Cable/), before checking active
audio endpoints.

For changes to the add-on, run:

```bash
bun run verify:call-assistant
bun run verify:local-concierge
bunx tsc --noEmit
git diff --check
```

`verify:call-assistant` includes filesystem fixtures for legacy and modern x64/
ARM64 VB-CABLE packages. On Windows it also runs
`scripts/verify-call-assistant-windows-dependencies.ps1`, which parses the actual
installer, loads only its probe/wrapper functions, and substitutes the process
boundary to verify that a new DriverStore directory and device binding are
discovered after setup. It covers orphaned legacy files/services, unregistered
staged packages, wrong hardware identity, unsigned bindings, provisioned versus
running drivers, duplicate failed devices, and failed Windows inventory. The
live PnP INF/provider/section binding plus the reviewed service binary's valid
signature is authoritative; `Win32_PnPSignedDriver` can lag after setup.
A fixture transport/signature
boundary retains real hash/ZIP checks under the actual child-local native
module-path setup, including rejection of a wrong archive hash.
It never downloads or executes a vendor installer or requests UAC.

The same verifier checks persisted Windows reboot receipts, same-boot Cortex
restarts/Fast Startup, a later full boot, reinstall, failed probes, and legacy
successful-install audit migration. The mounted
`scripts/verify-call-assistant-setup-ui.mjs` fixture exercises the actual Store
notice and its fetch/recheck/Cortex restart controls in a disposable headless
Chromium browser. A physical OS restart is still required to qualify a clean
driver installation; synthetic boot times do not constitute that evidence.

On 2026-10-12, reboot tracking and the mounted setup notice passed a physical
Windows restart using the production boot query and an isolated persisted
receipt. The OS boot changed from `2026-10-05T03:07:12.954Z` to
`2026-10-12T10:29:46.500Z`; the requirement changed from pending to verified,
and the notice displayed **Windows reboot confirmed**, including after a fresh
recheck. The then-current file inventory reported both dependencies; a later
PnP audit found that VB-CABLE was an orphaned legacy file/service, and the
registration probe correctly reported it missing before repair. The prepared post-login
runner was invoked manually after the restart; its JSON result and before/after
screenshots are private runtime evidence under
`.cortex-run/reboot-proof/6397ceaa2efe/`. This proof tested only reboot tracking and
does not qualify a clean vendor installation, the packaged app, or a physical
phone call.

The real repair on that machine then fetched the pinned VB-CABLE archive,
verified its hash and installer signature, and registered Windows package
`oem20.inf` (`vbMmeCable64_win10.inf`, version `3.3.1.7`). The authorized cleanup
removed only the newly created failed duplicate device. A physical post-install
restart at `2026-10-12T11:32:54.500Z` passed against the actual production setup
receipt: its hash, the tested product source hashes, and Git HEAD were unchanged;
the reboot projection became verified with `machineRestartRequired=false`.
Fresh PnP readback confirmed one signed VB-CABLE device and preserved VoiceMeeter,
both with problem code 0. **CABLE Input** and **CABLE Output** are healthy and
parented to that remaining device; Windows refreshed the stereo render label
from its pre-reboot **Speakers** label to **CABLE Input**. The mounted actual
setup notice displayed **Windows reboot confirmed**, including a fresh recheck.
The prepared post-login runner was invoked manually because its startup hook
had not run yet; the temporary hook was removed after verification. Private
JSON and screenshot evidence is retained under `.cortex-run/vb-cable-repair/`.
This qualifies the real driver repair, device/endpoint health and reboot
handling on this machine. A clean-machine packaged install, signed production
Phone Link route, and physical call remain separate, unverified evidence.

If packaging inputs change, run a standalone build followed by
`node electron/copy-assets.mjs`; the output must contain only the shared grant
JSON and the regular BlackHole guard `build.sh`/`main.c` below
`.next/standalone/call-assistant-assets/`. A release build must then exercise the
existing before-signing `afterPack` assertions. A clean packaged install/restart
and controlled physical call remain the release evidence for changes to the
automatic route.

