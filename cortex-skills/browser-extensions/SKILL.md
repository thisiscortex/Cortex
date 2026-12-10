---
name: browser-extensions
description: Develop and debug Electron MV3 browser extensions loaded into the internal browser — list, inspect, sync source, probe, and read logs.
requires: internal-browser
---

## Always

Cortex extension support is Electron MV3-compatible but not Chrome-complete — enterprise/policy APIs, native account tokens, printing, true Google sync, nativeMessaging, and Web Store auto-update are hard blocked unless shimmed.

## Details

For internal browser extension development, use this canonical loop: POST {"action":"extension-list"}, then {"action":"extension-dev-context","id":"<extension-id>"} or {"action":"extension-inspect","id":"<extension-id>"} to get sourcePath/runtimePath, editable/safeEditPath, manifest entry files, permissions, compatibility, runtime URLs, service-worker status, and retained log counts. Read/edit only files under safeEditPath when editable:true. After source edits, POST {"action":"extension-sync-source","id":"<extension-id>"} to copy the local-unpacked source into Cortex's patched runtime copy, reload, and return fresh logs/status. Use {"action":"extension-reload","id":"<extension-id>"} only to reload the existing runtime copy without syncing source.

Use {"action":"extension-probe","id":"<extension-id>"} before arbitrary eval; it safely checks runtime manifest, API availability, bridge health, tabs/windows/cookies/storage visibility, and worker status. Use {"action":"extension-logs","id":"<extension-id>","limit":80} for retained service-worker console/errors/bridge failures, {"action":"extension-clear-logs","id":"<extension-id>"} when you intentionally need a fresh capture, and {"action":"extension-eval","id":"<extension-id>","expression":"chrome.runtime.getManifest().version"} only for read-oriented probes not covered by extension-probe. Install dev folders with {"action":"extension-install-unpacked","path":"/absolute/source/dir"}; Chrome Web Store/ZIP/CRX imports are read/debug only unless reinstalled from local-unpacked source.

Treat webNavigation, externally_connectable page-to-extension messaging, chrome.cookies, contextMenus, downloads, declarativeNetRequest, notifications, commands, sidePanel, storage.sync, identity.launchWebAuthFlow, and popup badge updates as partial or shimmed and verify with extension-probe plus extension-logs. Useful Cortex shims include service-worker window/requestAnimationFrame, chrome.windows, chrome.sessions, tabs/window bridges, cookie bridge, page polyfill injection under extension CSP, LavaMoat/offscreen/sandbox compatibility patches, and the local-unpacked source sync workflow.

Call these actions through `mcp__cortex__browser_command`; never use curl or arbitrary shell/network access.
