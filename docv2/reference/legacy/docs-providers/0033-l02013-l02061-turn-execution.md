### Turn execution

`lib/engines/codex-app-server.ts` owns app-server JSON-RPC. It starts or resumes
threads, starts turns, streams deltas/items, exposes approval requests, injects
optional MCP servers, and returns the provider thread ID as the session ID.
Durable Codex, Local, and Meta turns use a dedicated app-server process and do
not resolve or reject until its process tree is proven terminated; this releases
the provider rollout's single-writer lock before another resume can begin and
keeps rotating turn-capability tokens out of reusable processes. Only an
explicitly new ephemeral thread may reuse an initialized process by spawn
identity, one turn at a time, with five-minute idle eviction. Any failed RPC or
Stop/interrupt kills that process instead of returning it to the pool.
For a current named trading request, the installed AI Trader app is one of
those per-spawn servers, so the active Codex (or isolated Local) model receives
product instructions and tools rather than a copied prose-only capability hint.

For ordinary native Codex chats, the route passes the exact Fast tier ID
advertised by the selected live model, or the app-server `default` sentinel for
authoritative Standard speed. `lib/engines/codex-app-server.ts` puts it only on
`turn/start.serviceTierForTurn`; it is never part of `thread/start`,
`thread/resume`, process-pool identity, `extraConfig`, compaction, or
`~/.codex/config.toml`. Meta and Local app-server transports, ChatGPT Web models,
realtime speech threads and headless callers do not inherit the field. A tier
An older or unverified app-server receives no new tier field. A tier rejection
is terminal for that request; Cortex does not retry the prompt at Standard
speed. A paired Remote Control daemon receives the same field on its
ordinary Codex `turn/start`; daemon selection and ownership remain unchanged.

Stop and timeout first send `turn/interrupt`, then the process is torn down
(`stopProviderTurn`). Codex drops an interrupted agent message from the rollout,
so Cortex waits for the turn's terminal event and re-adds the text that had
streamed as an assistant message through `thread/inject_items`; the transcript,
the ChatGPT app and the model's next turn then all keep it. Each step is bounded
(3 s) and best-effort; a failed turn (not a Stop) keeps no partial reply.

Codex app-server also exposes the native goal operations used by the engine and
a native steering target containing both thread ID and expected provider turn
ID. The app-server process must remain alive for steering.

Its context adapter resumes the persisted thread before sending the native
`thread/compact/start` RPC, waits for the matching compaction turn's terminal
notification, and listens for `thread/tokenUsage/updated` when available. The
Local and Meta providers reuse that adapter with their isolated Codex homes and
provider bridges.

`lib/codex-cli-auth.ts` handles auth status/errors. `lib/agent-models.ts` reads
the live Codex catalog and adds explicitly supported preview fallbacks when the
installed CLI has not yet advertised them.

