## Steering and Stop

One product action uses three provider mechanisms:

- Codex: native app-server `turn/steer`.
- Grok: ACP `session/cancel`, then `session/prompt` on the same connection.
- Claude/Antigravity: safe interrupt then resume.

Local is unsupported. Stop always wins over steering, clears pending steering,
and prevents a replacement run. Steering text is preserved exactly and must not
receive hidden runtime-memory wrapping a second time.

