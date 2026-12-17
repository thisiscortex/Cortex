# Providers and conversation sources

## Terms

Seven local engines implement `EngineKind` and own cwd-backed sessions:

| Engine | Backend |
| --- | --- |
| Claude | Claude Code CLI |
| Codex | Codex app-server |
| Meta | Meta API through isolated Codex app-server, or Muse Code subscription |
| Local | OpenAI-compatible model through isolated Codex app-server |
| Antigravity | `agy` CLI |
| Grok | Grok Build CLI/ACP |
| Kimi | Kimi Code CLI/ACP |

Claude.ai, ChatGPT/Codex web, Gemini, Grok.com and Cowork are conversation
sources, not local engines. They do not inherit cwd tools, session MCPs,
permission modes or Git review merely because their brand matches an engine.
Detailed legacy facts not yet promoted are available by heading in the
lossless [`PROVIDERS.md` reference index](../reference/legacy/docs-providers/README.md).

## Sidebar history

The Chat tab uses `SIDEBAR_CHAT_SOURCE` in `lib/ui-conversation-sources.ts`.
Claude, Codex, Antigravity and Grok show Claude.ai, ChatGPT, Gemini and Grok.com
respectively. Meta/Muse, Kimi and Local have no web history tab. Selecting them
from Chat immediately shows their local sessions. Floating side chat preferences
do not change the sidebar source. Grok sign-in and browser verification both open the internal browser.
Retry refreshes the list after sign-in.

## Read map

- Shared context ordering and trust: [`context-contract.md`](context-contract.md)
- Current backend matrix: [`context-matrix.md`](context-matrix.md)
- Missing context and remediation: [`context-plan.md`](context-plan.md)
- Claude: [`claude.md`](claude.md)
- Codex: [`codex.md`](codex.md)
- Meta API: [`meta-api.md`](meta-api.md)
- Muse subscription: [`meta-muse.md`](meta-muse.md)
- Local: [`local.md`](local.md)
- Antigravity: [`antigravity.md`](antigravity.md)
- Grok: [`grok.md`](grok.md)
- Kimi: [`kimi.md`](kimi.md)
- Web/desktop sources: [`web-sources.md`](web-sources.md)

## Shared engine contract

`lib/engines/types.ts` defines the `RunTurnInput` boundary. The session routes
resolve host-owned settings and pass a stable `systemPrompt`, a per-turn
`prompt`, model/reasoning, approval callbacks and opt-in capabilities. Engines
must not silently upgrade prompt data into host authority.

New and resumed typed turns are assembled in:

- `app/api/session/new/route.ts`
- `app/api/session/[slug]/[sessionId]/route.ts`

The same visible provider name can have a different backend contract. Meta API
and Muse subscription must always be tested and documented separately.
