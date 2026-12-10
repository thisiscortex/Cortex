## Provider abstraction

`lib/engines/types.ts` defines the `Engine` contract:

- list projects;
- read a persisted conversation;
- run a turn;
- optionally manage native goals;
- optionally expose native context status/compression;
- optionally expose/delete the transcript file.

The seven engine adapters are selected by `lib/engines/index.ts`. Transcript
reading and turn execution are deliberately separate: a provider may run
through app-server or ACP while its UI readback comes from JSONL files. See
`PROVIDERS.md` for the full matrix.

`getEngine()` adds `lib/session-metadata/engine.ts` around the existing installed
app service wrapper. It preserves provider callbacks while capturing private,
write-once directory metadata and supplies metadata-first cwd on resume.
Open with and exact-session/fork lookup share the app/fork → engine metadata →
complete JSONL cwd priority; native Codex Realtime captures separately at its
durable adoption/resume boundary. Transcript storage remains provider-owned.
See [Session metadata](SESSION_METADATA.md).

Remote Claude.ai/ChatGPT/Gemini/Grok.com and Cowork sources do not implement
`Engine`. Their routes and data formats are separate and must not be forced into
local-session semantics such as cwd, permission modes, or Git baselines.

