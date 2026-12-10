## Saved voice history interface

| Route | Method | Contract |
| --- | --- | --- |
| `/api/voice/history` | GET | `provider`, `slug`, `sessionId`, optional nonnegative ordinal `before`; no-store `{ rows, before }`; at most 200 rows and 2 MiB per page; protected lease required |

Each row contains `id`, `role` (`user`/`assistant`), `text`, numeric `timestamp`
and response-only `sequence`. The ordinal is never a provider transcript index.
Invalid identity/cursor returns 400; wrong project with existing history returns
404; locked protected identity returns 423. No archive returns an empty page.
The client emits `call_identified` with the non-secret history call ID to prevent
live/archive duplication. Server `cortex/realtime/voice-history-warning` maps to
SSE `voice_history_warning`; save failure remains visible while audio continues.
