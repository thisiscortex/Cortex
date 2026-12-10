## Standalone Mini App CLI sessions

An opt-in persistent `@cortex/miniapp-cli-sdk` turn does not call
`getEngine()` and does not write this Cortex metadata store. It deliberately
uses the user's ordinary Codex, Claude, Muse Code, Antigravity, Grok or Kimi
CLI session store: the first persistent turn creates the provider transcript,
the SDK captures the provider ID, and later SDK turns use native resume. Cortex
discovers that external transcript through that provider's existing metadata/
transcript tiers exactly as it discovers a chat created in the CLI. Provider
session metadata establishes the project directory, so the chat appears under
the same provider/cwd without an import or duplicate Cortex metadata record. A Mini App may save the opaque ID in its
own native state for relaunch, but the renderer cannot choose it and the SDK
never posts it to Cortex. Opening or continuing the chat from Cortex may then
capture ordinary Cortex session metadata through the normal engine path.
The Codex rollout remains single-writer. Cortex identifies external
`codex_exec` originators from bounded header facts and disables its idle writer
hold after a Cortex turn on those sessions, allowing the standalone SDK to
resume the same provider ID again. A genuinely active writer is not preempted.

