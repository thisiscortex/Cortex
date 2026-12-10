### Sidebar Chat tab

The sidebar's **Chat** tab, left of Local CLI and present for every provider,
lists the first page (up to 50) of the web chat source currently selected for
that provider in the side-chat launcher (Claude.ai, ChatGPT, Gemini, or
Grok.com). Claude.ai and ChatGPT rows open directly in the main chat view;
Gemini and Grok.com rows open in their side-chat popup, which owns the
browser-bridge detail fetch. `components/web-conversations/ChatPanel.tsx`
loads the list lazily the first time the tab is shown for a source.

