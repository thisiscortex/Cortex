## Primary window chrome

`window.claudeSessions.windowChrome` is a read-only preload value:
`integrated-macos` only on macOS with the primary window's
`--cortex-integrated-titlebar` launch argument, otherwise `native`.
`app/layout.tsx` consumes it before hydration to set the HTML
`data-cortex-titlebar` appearance marker; the root `WindowChrome` client
component reapplies it after hydration. It adds no IPC or persisted setting.

