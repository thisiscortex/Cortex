## Shared Cortex inference and MCP readiness

App API **1.4** and SDK **0.3.0** expose AG-UI on the app's authenticated private
host socket. The manifest declares `llm:invoke`; Cortex selects its configured
default provider and saved model/reasoning. App aliases cannot choose another
account or supply a provider credential.

The runner reuses the isolated, tool-disabled Claude/Codex/Grok/Muse/Antigravity adapters.
Local and Kimi return an explicit unsupported error for inner app
inference. All seven outer Cortex engines still receive the installed app's MCP
through the normal capability registry.

The app owns an authenticated OpenAI-compatible loopback gateway that translates
Vibe requests to AG-UI. Its generated token is a local process capability, not
an OpenAI account key. The trusted Node service holds the Cortex host token;
actual provider credentials remain in Cortex's provider process/home. Cortex
returns text or requests for offered app tools; the app executes those tools.
Host shell/browser/MCP tools are not attached to inner app inference.

Before `getEngine().runTurn`, Cortex prepares managed services for installed
MCP apps declaring `llm:invoke`. Startup is deduplicated per app, optional app
failures remain local, and Stop interrupts the wait before the provider starts.
The app does not need to be opened manually for its MCP to work.

