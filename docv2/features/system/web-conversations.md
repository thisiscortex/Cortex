# Web conversations

Claude.ai, ChatGPT/Codex web, Gemini and Grok.com use authenticated remote
conversation adapters. Cowork reads Claude Desktop audit sessions. They are UI
sources, not local Engines, and do not inherit cwd tools or session MCPs.

Owners: web-source modules/routes, `electron/web-conversation-main.js`, web
conversation components and native browser partitions. See
[`../../providers/web-sources.md`](../../providers/web-sources.md).

ChatGPT Lock chat uses a server-side account PIN that must never be logged,
stored locally or placed in a URL; it is unrelated to local Chat Lock.

ChatGPT replies use the fixed markup/widget contract and may show generated
websites inside a resizable side chat. Raw provider tags are never trusted HTML;
see [`../chat/web-artifacts.md`](../chat/web-artifacts.md).

Verify: web conversation and locked-chat verifiers, typecheck and authenticated
read/send tests only with intended accounts.
