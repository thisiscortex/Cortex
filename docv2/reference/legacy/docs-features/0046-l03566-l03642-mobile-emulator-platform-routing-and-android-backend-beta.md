### Mobile Emulator platform routing and Android backend (beta)

The Workbench exposes a first-class **Mobile Emulator** tab. macOS exposes an
iOS/Android selector. Switching suspends the prior backend: its frame/build work
stops, agent authority is revoked, and a ten-minute idle shutdown starts for a
Cortex-launched Android AVD. Returning before expiry cancels that timer and
resumes the same attachment; externally started AVDs are preserved. Windows exposes Android only. Windows
ARM64 reports an explicit unsupported state because Google's Windows Android
host tooling does not support ARM-based CPUs; web-only Next and other platforms
receive no bridge.

No Mobile Emulator tab is restored on Cortex launch; it opens only after an explicit
Browser New-page Workbench menu/View-menu/header action or an authorized launch reveal. Starting Cortex creates
the authenticated loopback bridge but never boots a device. A Cortex-started
Android AVD carries a private random process marker plus an owner-only receipt;
the next launch reaps only an exact recorded orphan after command-line proof.
Unrecorded or externally started emulators are never inferred to be Cortex-owned.

The Android backend uses an installed SDK at `ANDROID_SDK_ROOT`, `ANDROID_HOME`
or the platform-standard Android SDK directory. Cortex never resolves a bare
`adb`/`emulator` from `PATH`, bundles Android Studio/system images, accepts SDK
licenses, creates/wipes/deletes AVDs, or reparents the emulator's Qt HWND. The
user selects an existing AVD. Cortex attaches an already-running `emulator-*`
serial without claiming shutdown ownership, or starts the selected AVD
headlessly on one bounded even console port and waits for
`sys.boot_completed=1`. Up to two Android attachments are retained because each
AVD has a materially larger RAM budget than an iOS simulator attachment.

For Cortex-started AVDs the panel renders a token-authenticated emulator gRPC
PNG stream scaled to 540×1200. A renderer ACK leaves at most one frame in flight
and one newest pending frame; `createImageBitmap` decodes into a stable canvas.
Externally started AVDs and failed/unavailable gRPC setup retain the bounded
`adb exec-out screencap -p` fallback. The panel maps the canvas to the physical
display size and supports tap, swipe, Home, Back, Recent, Power and direct
computer-keyboard input after the user clicks the device frame. Printable
US-keyboard text crosses the host adb process through stdin, not argv or logs;
fixed Enter/Backspace/Tab/Escape, arrow and forward-delete keys use allowlisted
Android keycodes. On a Cortex-started AVD, non-ASCII input uses the authenticated
gRPC clipboard followed by a fixed Ctrl+V key combination. Agent UI readback
normalizes at most 250 UIAutomator nodes and omits `text` and `content-desc`
values. Closing the pane, switching backend, or explicitly detaching starts the
same ten-minute idle timer for a Cortex-launched AVD; reactivation cancels it.
Session deletion/device switch/turn completion revoke authority. Graceful quit
uses bounded TERM-then-KILL exit proof and retains the recovery receipt if exit
cannot be proved. A hard crash leaves that receipt for exact-marker cleanup on
next launch. Externally started AVDs remain untouched unless the user explicitly
chooses **Shut down**.

An attached durable Android session gets seven base `android_emulator_*` tools.
Outside Plan mode, a canonical workspace adds approval-gated asynchronous
build/run and read-only build status. Cortex discovers a Gradle wrapper below
the workspace, invokes `GradleWrapperMain` through a resolved Java binary rather
than a batch/shell command, redirects Gradle home/build output to owned temp,
selects one regular debug APK, derives package/activity through fixed SDK
`aapt`, installs and launches only on the attached serial, requires `pidof`
readback, then emits the exact launch event. Stop/revoke/backend suspension
aborts the job and deletes its temp output without shutting down the device.

Source, capability, UI and hermetic build proof pass on macOS. The local SDK
35.4.9 booted an Android 16/API 36 ARM64 Google APIs AVD headlessly; Cortex
attached it, rendered live frames, drove Home/Recent, and physically preserved
the same `emulator-5554` process across Android → iOS → Android switching.
A real provider turn against that AVD and a physical Windows x64 WHPX/package
run remain release gates.

The fallback ADB PNG loop deliberately yields 750 ms after each completed
capture; on the local 1344×2992 AVD it delivers roughly 0.67 FPS. The production
gRPC path delivered 221 acknowledged 540×1200 PNG frames over 9.95 seconds
(22.1 FPS, 45.2 ms mean and 88.1 ms p95 interval) against a disposable 60 Hz
animation APK. A 360×800 run reached 26.2 FPS, but 540×1200 was retained for the
sharper dock image. RGB888 over gRPC and shared-file transport were measured at
9.5 and 10.6 FPS respectively because the 1.94 MB raw frame still crossed Node
and renderer IPC; PNG streaming therefore remains faster in this architecture.
Emulator `sendKey` returned success without affecting guest Home/ASCII input on
SDK 35.4.9, so proven ADB key/text paths remain authoritative instead of
reporting false success.

