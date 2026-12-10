### iOS Simulator pane (beta)

Local agent chats in the macOS Electron app expose iOS through the **Mobile
Emulator** Workbench tab. The user chooses one of Xcode's available simulated
iPhones or iPads; Cortex attaches a booted device or boots a shut-down device,
then streams its screen without opening or controlling `Simulator.app`. With an
AXe helper from MobileBuildMCP the stream accepts tap, swipe, Home, Lock and
computer-keyboard input after the user clicks the device frame. Printable input
is serialized through AXe; control keys use fixed HID codes, while non-US text
uses the simulated device pasteboard plus a fixed Cmd-V chord. macOS builds pin MobileBuildMCP 2.7.1 / AXe 1.8.0,
verify the binary and framework-tree hashes, copy only those reviewed native
assets/notices, and thin every Mach-O to the package target before app signing.
Development can use that local package or an explicit
`CORTEX_IOS_SIMULATOR_AXE` override. Without a helper, the pane remains a
one-frame-per-second read-only `simctl` preview; packaged runtime never falls
back to a mutable global AXe installation.

Attachments are process-memory, session-keyed and device-exclusive, with at
most four retained across Cortex. Closing the pane stops streaming without
changing the device. **Detach** returns the pane to device selection and starts
a ten-minute idle shutdown only for a device Cortex booted; reopening the same
session cancels that timer. Normal Cortex quit shuts down only Cortex-booted
devices. A device that was already booted is preserved unless the user presses
the explicit **Shut down** action. Deleting a session or its project releases
the retained slot immediately; Cortex shuts down that device only when Cortex
was the process that booted it.

An attachment on a durable local session conditionally adds seven base tools to the
existing first-party `cortex` MCP: status, JPEG screenshot, bounded accessibility
projection, tap, swipe, stdin-only typing, and Home/Lock/side button. The session
route obtains a short-lived Electron capability for the current turn; detach,
device switch, adoption, expiry and turn completion revoke it. A model never
receives attach/switch/shutdown/erase authority or the host launch bearer. The
Mobile Emulator tab opens or becomes active when the attached session's agent begins a simulator action and
temporarily blocks human input so evidence is not corrupted by simultaneous
gestures. Draft attachments adopt to the durable identity after the first turn;
the first draft turn itself has no simulator tools because no provider session
exists when its MCP process starts.

Outside Plan mode, a session with a canonical workspace adds two more tools:
approval-gated build/run start and read-only job status. A build request reaches
the live turn approval registry first; Electron then grants that exact
capability/turn one 60-second, single-use build authorization. The host discovers
only Xcode containers and shared schemes below the canonical session cwd, builds
with a credential-free narrow child environment and isolated temporary HOME/TMP
into owned temporary DerivedData, installs and launches only on the attached
UDID, verifies the installed app container, deletes DerivedData and emits an
exact launch event. Stop, detach, session deletion, device switch, turn revoke
or app quit abort unfinished work. The pane does not auto-open when a build
merely starts or fails; it opens after the verified launch event. Plan mode does
not receive either build tool.

Rotation, display presets and user-owned screenshot/recording export remain
planned; see `plans/ios-simulator/README.md`. Current live proof covers the Electron host and
real Cortex MCP over stdio on an iPhone 18 Pro simulator. An Apple
Development-signed arm64 directory package also passed helper/framework/app
signature checks, packaged launch and physical packaged-helper
screenshot/accessibility/Home/cleanup. This is not Developer ID
notarization/stapling or a real turn from every provider. A disposable Xcode 27
SwiftUI project physically passed the new job on an iPhone 18 Pro simulator:
build, install, launch, app-container readback, exact launch event, 59,809-byte
JPEG, uninstall and owned-device shutdown. That run used the host's one-use
grant after hermetic approval tests; it is not yet a real provider/visible-card
acceptance run.

Real resumed-provider acceptance now also passes for Codex and Claude. Codex
called status and screenshot and reported a 596,136-byte JPEG; Claude loaded the
deferred schemas, called the same two tools and reported 596,579 bytes. Both
disposable provider sessions were deleted and the device returned to
`Shutdown`. Claude persists an MCP image as a normal provider-owned
`tool-results/<session>/` artifact while the session exists; Cortex session
deletion now removes that exact sidecar together with the JSONL transcript,
without touching sibling sessions or project memory.

