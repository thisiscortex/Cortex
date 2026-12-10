## 7. Conversation steering and Stop

For Claude, Codex, Grok, and writable Antigravity sessions, the composer remains
available while a turn runs. Submitting text becomes a **Steer** operation:

- partial assistant output is finalized before the steering user row;
- the exact text is delivered to the same conversation;
- Codex applies native same-turn steering;
- Grok cancels/re-prompts the same ACP session;
- Claude/Antigravity safely interrupt then resume; and
- only one steering transition is accepted at a time.

New-session steering queues until a durable/resumable provider session exists.
Stop is a separate action and wins all races. Local LLM deliberately disables
steering and returns an explicit server error if called directly.

The full protocol and exclusions live in
`plans/conversation-steering/README.md`; the stable interface is summarized in
`INTERFACES.md`.

