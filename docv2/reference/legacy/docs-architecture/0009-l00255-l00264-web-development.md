### Web development

`bun run dev` starts the Next.js UI on the first free active-profile development
port (Cortex `31000–31999`, W3I `33000–33999`). HTTP routes work, but
Electron-only features are absent unless their loopback bridge environment
variables point at an already-running native controller. Cortex Browser has no
second headless engine: its route returns `503` without the Electron bridge.
Gemini and Grok.com history/send likewise require the desktop bridge and return
`WEB_HISTORY_DESKTOP_REQUIRED` when it is absent.

