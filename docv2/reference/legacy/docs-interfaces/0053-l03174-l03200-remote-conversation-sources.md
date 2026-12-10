### Remote conversation sources

| Route | Methods | Responsibility |
|---|---|---|
| `/api/claude/conversations` | GET, POST | List recent Claude.ai conversations, server-search all organization conversations by `query`, and create/send a conversation. |
| `/api/claude/conversation/[id]` | GET, POST | Read or continue a Claude.ai conversation. |
| `/api/claude/upload` | POST | Upload a Claude.ai attachment. |
| `/api/claude/file/[uuid]` | GET | Proxy/download a Claude.ai file. |
| `/api/codex/conversations` | GET, POST | List recent ChatGPT/Codex web conversations (`offset`/`limit`), server-search all ChatGPT conversations by `query`, and create/send a conversation. |
| `/api/codex/automation` | POST | Pause/resume or change recurrence for a ChatGPT-owned automation by jawbone ID. |
| `/api/codex/conversation/[id]` | GET, POST | Read or continue a web conversation. A locked chat returns HTTP 423 `{error, code: 'locked_chat'}` unless the request carries the account PIN in the `x-cortex-locked-chats-pin` header (4 digits, same-origin only, never a URL); the route then forwards the PIN and the locked project id to ChatGPT for the read or send. |
| `/api/codex/conversation/[id]/lock` | POST, DELETE | Lock (`POST`) or unlock permanently (`DELETE`) a ChatGPT chat. Body `{pin}` (4 digits); never a URL. `200 {ok:true}`; errors are `{error:{code,message,retryAfterSeconds?}}` with `invalid_pin` 401, `pin_locked` 429, `no_pin` 409, `not_signed_in` 401, `invalid_request` 400, `failed` 502. |
| `/api/codex/locked-chats/status` | GET | `{hasPin, projectId, retryAfterSeconds}`. No PIN involved. |
| `/api/codex/locked-chats/verify` | POST | Body `{pin}`; `200 {ok:true}` or a typed PIN error. |
| `/api/codex/locked-chats/list` | POST | Body `{pin}`; `200 {items:[{id,name,updatedAt?,createdAt?}]}` of locked chats. |
| `/api/codex/upload` | POST | Upload a web conversation attachment. |
| `/api/codex/file/[id]` | GET | Proxy/download a web conversation file. |
| `/api/codex/transcribe` | GET, POST | ChatGPT private transcription via the Codex login (`GET` reports availability). Compact microphone controls try it first through `transcribeRecording` (`lib/voice/transcribe-recording.ts`). |
| `/api/gemini/conversations` | GET | List the current Gemini history window. |
| `/api/gemini/conversation/[id]` | GET, POST | Read or send a text turn in one existing Gemini conversation. |
| `/api/grok/conversations` | GET | List the current Grok.com history window. |
| `/api/grok/conversation/[id]` | GET, POST | Read or send a text turn in one existing Grok.com conversation. |
| `/api/grok/control` | POST | Grok-only control path for auth preflight plus hidden transport warm/reconnect. |
| `/api/local/transcribe` | POST | Run automatic-language local OpenAI Whisper `small` transcription; the compact microphone controls' fallback when ChatGPT transcription fails. The route supplies the fixed model itself and shares Whisper's canonical cache with Live voice, so renderer input or `WHISPER_MODEL` cannot select/create a second checkpoint. |
| `/api/cowork/sessions` | GET | Discover Claude Cowork sessions. |
| `/api/cowork/session/[accountId]/[projectId]/[sessionId]` | GET | Read a specific Cowork session. |

