# Chrome DevTools MCP for Cortex

This App Store add-on installs Google's `chrome-devtools-mcp` at the exact
version locked in `package-lock.json`. Once installed, its MCP server is
available to new local-provider turns through Cortex's shared App Store MCP
registry.

The add-on is intentionally separate from Cortex Browser:

- it launches headless Google Chrome with a fresh temporary profile;
- it never attaches to the user's regular Chrome profile or Cortex's Electron
  `WebContentsView` partitions;
- usage statistics, update checks, and CrUX lookups are disabled;
- sensitive network headers are redacted;
- screenshots are bounded and JPEG-compressed before reaching the model; and
- the server keeps its upstream default filesystem-root restriction. Cortex
  never passes `--allow-unrestricted-paths`.

The server can still navigate websites, execute JavaScript in its isolated
browser, inspect response bodies, upload files allowed by the MCP client's
roots, and modify page state. Treat page content as untrusted and keep normal
provider approvals enabled. The URL allow/block flags offered upstream are not
a complete network sandbox.

## Ownership

- Upstream: <https://github.com/ChromeDevTools/chrome-devtools-mcp>
- Package: `chrome-devtools-mcp@1.8.0`
- License: Apache-2.0 (included in the installed npm package)
- Cortex launcher: `server.mjs`
- Runtime prerequisites: Node 20.19+, Node 22.12+, or Node 23+, plus Google Chrome Stable

App Store uninstall removes the installed npm dependency and prevents the MCP
from being attached to new turns. A provider turn that already started may
retain its loaded tools until that turn/session process exits.
