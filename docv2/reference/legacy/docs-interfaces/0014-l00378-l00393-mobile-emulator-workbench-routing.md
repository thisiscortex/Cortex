### Mobile Emulator Workbench routing

Mobile Emulator is a first-class, deduplicated Session Workbench tab. The
Browser New-page Workbench menu, header/View-menu toggle and verified simulator/emulator activity
or launch events all open or focus that same tab for the current Workbench
owner. Closing the tab unmounts the active platform panel and therefore calls
its existing `deactivate` lifecycle; it does not release the session attachment.
Session/project deletion remains the only automatic Workbench cleanup that
calls `release`.

The Workbench owner and device owner are deliberately separate values. Tab
identity uses the provider-qualified conversation owner, while device IPC uses
`draft:<provider>` or `session:<provider>:<encodedSessionId>`. On first-turn
adoption the tab is rekeyed and the mounted panel adopts the device attachment;
the Workbench owner must never be sent directly as simulator/emulator authority.

