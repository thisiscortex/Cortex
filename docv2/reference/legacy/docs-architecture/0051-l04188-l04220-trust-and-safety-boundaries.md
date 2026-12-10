## Trust and safety boundaries

- The app executes local provider CLIs and, in Full permission mode, may grant
  them broad filesystem/shell access. Default and Plan route write/command/tool
  actions through approvals where the provider supports it.
- Computer control and Obsidian are per-session opt-ins. The Computer MCP server
  and the Obsidian skills/sandbox socket access are attached only for selected
  turns.
- Browser pages and extensions are untrusted. Page data crosses into the app
  through sanitized context/diagnostic shapes and context-isolated preloads.
- Native app plugins are allowlisted by product-specific Electron controllers.
  AI Trader's broad host/data/financial effects are disclosed at installation;
  the main renderer can invoke only status/install/open/uninstall. The dedicated
  preload exposes fixed product operations, never either launch token or the
  utility-engine adapter. Internal provider routes and MCP bridge actions use
  separate per-launch tokens. The reviewed page retains the upstream scheduler
  and order behavior and can place real orders when the user configures it to
  trade. The separate Cortex-session MCP path remains stricter: it requires a
  fresh native plan, exact acknowledgement, consume-before-submit, repeated
  risk checks, exchange acknowledgement, and post-submit readback.
- Wallet submission is a two-stage prepare/submit flow with revalidation and
  an explicit popup/policy approval boundary. Never collapse it into an
  arbitrary automatic `eth_sendTransaction` path.
- Web provider auth uses local cookies/tokens and private APIs. Gemini/Grok.com
  list/read/send requests stay in Electron and require a per-launch token on the
  loopback bridge. Send targets and bodies are fixed/bounded, and canonical
  readback confirms completion. Do not expose credentials, bootstrap values, or
  provider-private request values to the renderer or logs.
- Local file-serving routes must keep their allow/containment checks; they are
  not general-purpose arbitrary file servers.
- Loopback bridges bind to `127.0.0.1`. Treat expansion beyond loopback as a
  security-sensitive architecture change.

