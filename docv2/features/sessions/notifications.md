# Session notifications and activity

Cortex projects active/running/completed turns into sidebar activity and an
optional completion feed/native notification. Draft identities are adopted only
after canonical session proof. Notifications contain bounded presentation text,
not hidden context, secrets or raw provider errors.

Owners: `lib/session-completion-feed.ts`, notification policy/presentation,
`app/api/session/notifications/route.ts`, `components/task-notifications/` and
`electron/task-notification-main.js`.

Verify: notification draft adoption, active/terminal state, disabled policy,
deep-link/open behavior and real native permission/display smoke.
