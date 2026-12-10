### Native notification checks

macOS development launchers compile the small in-process notification permission
adapter automatically; a manual `electron .` launch should first run
`bun run build:notification-permission`. The build needs a selectable Xcode
macOS SDK and Node-API headers (node-gyp downloads headers when absent). Both
native development helpers select `xcrun --sdk macosx` and pass that SDK's
explicit sysroot, so Xcode 26 and Xcode 27 each use their matching compiler/SDK
instead of a mismatched CommandLineTools SDK symlink. `afterPack`
builds the selected architecture into `Resources/notification-permission.node`
before signing. Generated development binaries stay ignored. A Next build alone
does not certify native notification delivery.

Windows startup explicitly uses the selected product's `appId` as its AUMID;
the installer stamps its Start Menu/Desktop shortcuts and registers the per-user
display name, and packaged startup repairs missing Start Menu identity. The
WinRT permission query receives that same identity. Plain desktop apps need a
first toast before reading `Setting` ([Microsoft's compatibility adapter](https://github.com/CommunityToolkit/WindowsCommunityToolkit/blob/main/Microsoft.Toolkit.Uwp.Notifications/Toasts/Compat/ToastNotifierCompat.cs)).
Only explicit Allow initializes it with a silent, popup-suppressed probe that
is immediately removed. `bun run verify:windows-notification-registration`
uses a nonce-named temporary app identity and real Electron Shell/WinRT to prove
the missing-setting HRESULT, shortcut repair, passive-versus-Allow boundary,
probe removal, and later status readback. It cleans up only its own shortcut and
registry entries, without changing notification preferences. The runtime proof
can also run against a packaged adapter with
`node scripts/verify-windows-notification-registration.cjs <absolute-path-to-app.asar>`.
The unit suite checks all SDK denials and macOS passive behavior. Actual Windows Settings
revocation, user-visible delivery/click behavior and signed macOS authorization
remain packaged smoke tests (see [Electron platform requirements](https://www.electronjs.org/docs/latest/tutorial/notifications#windows)).
The updated installer alone cannot fix an old app's permission query: release
the app ZIP containing the native adapter fix alongside the rebuilt installer.

The mounted transcript verifier also covers popup completion between discovery
polls, observed auth errors, canonical/live deduplication, composer containment
at all font scales, and permission onboarding plus Settings recovery after
Not now. It also checks delayed approval focus and retry after a failed saved-history read. Fixture proof is separate from packaged OS permission/delivery tests.

