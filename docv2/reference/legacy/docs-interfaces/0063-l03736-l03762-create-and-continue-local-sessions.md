### Create and continue local sessions

`POST /api/session/new` accepts JSON or multipart form data.

| Field | Type/meaning |
|---|---|
| `message` | Required unless multipart `files` are present. |
| `cwd` | Optional working directory; `~` is expanded. Missing creates an app-managed Documents directory. |
| `provider` | Optional engine kind; may also be a query parameter. |
| `chat` | Codex-only chat-directory mode. |
| `model`, `reasoning` | Validated against the live/fallback provider catalog. |
| `browserMemory` | Hidden, size-limited runtime context normalized by `lib/browser-memory.ts`. |
| `systemPrompt` | Stable system/developer guidance, separate from untrusted runtime memory. |
| `ponytailMode` | Optional Cortex-native implementation guidance: `off`, `lite`, `full`, or `ultra`; defaults to `off`. Kimi rejects non-off values until resumed ACP instructions can be replaced safely. |
| `computerControl`, `obsidian` | Per-session tool opt-ins. |
| `cortexBuilder` | Explicit Builder-assistant opt-in for every `EngineKind`; sessions whose cwd is the configured Builder Develop workspace receive the same MCP and fixed publish/readback safety guidance automatically. |
| Cortex capability context | Route-owned `{ origin, surface }` attaches the read-only guide MCP and, on `surface:cortex`, the action MCP. Realtime may additionally carry an opaque active-call handle; clients cannot supply it on typed routes. |
| multipart `files` | Composer files staged under the selected cwd; each is limited to 25 MiB. |

`POST /api/session/[slug]/[sessionId]` accepts JSON `message`, `provider`,
`model`, `reasoning`, `browserMemory`, `systemPrompt`, and an array of absolute
attachment paths previously returned by `/api/uploads`. Either text or an
attachment is required. Both routes return the NDJSON protocol described above.
For every successful real provider invocation, `done.model` is the normalized
effective model reported by the engine or the validated route selection. It is
additive, so older consumers can ignore it.

