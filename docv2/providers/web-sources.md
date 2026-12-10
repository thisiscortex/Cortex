# Web and desktop conversation sources

These sources appear in the workspace but do not implement the local `Engine`
contract.

| Source | Read | Send | Local cwd/tools | Continue in CLI |
| --- | --- | --- | --- | --- |
| Claude.ai | yes | yes | no | archive/import |
| ChatGPT/Codex web | yes | yes | no | archive/import |
| Gemini | bounded recent list/read | existing-thread text | no | desktop text archive |
| Grok.com | bounded recent list/read | existing-thread text | no | desktop text archive |
| Cowork | read-only audit | no | no | no |

`lib/ui-conversation-sources.ts` is the total capability map for UI sources.
Authenticated web bridges and Electron browser partitions own remote access;
local provider settings must not leak into them.

ChatGPT server-side Lock chat is unrelated to local encrypted `chat-lock`.
Continue-in-CLI creates a safe local archive/project; it does not turn the
original web thread into an Engine session.

## Read before editing

- `lib/ui-conversation-sources.ts`
- `lib/conversation-project.ts`
- `lib/web-conversation-project.ts`
- `lib/claude.ts`
- `lib/codex-web.ts`
- `lib/gemini-web.ts`
- `lib/grok-web-history.ts`
- `lib/cowork.ts`
- `electron/web-conversation-main.js`

## Verify

Run web-source and conversation-project verifiers, then authenticated read/send
smokes only when the relevant account is intentionally available.
