# ChatGPT markup and web artifacts

ChatGPT/Codex web replies may contain provider markup and inline application
blocks. Cortex parses a fixed tag set into native writing, image, map, video,
source and component renderers instead of displaying raw tags. Unknown markup
stays inert text.

HTML widgets and generated websites are projected into bounded `webArtifact`
records, stored in a process-local registry and rendered in sandboxed previews.
Only provider metadata tied to the exact message may become a widget; local
paths and arbitrary scripts are not accepted as authority. Side-chat preview
width is user-resizable without changing the remote conversation.

Owners: `lib/chatgpt-markup/`, `components/markdown/chatgpt/`,
`lib/web-artifacts/`, `app/api/web-artifacts/`, `components/web-artifacts/` and
web-conversation transcript/popup integration.

Verify: ChatGPT markup parser/renderer tests, web-artifact registry/route tests,
Markdown surfaces and a real signed-in reply with an inline widget/site.
