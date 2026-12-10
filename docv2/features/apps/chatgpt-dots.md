# ChatGPT Dots

ChatGPT Dots exposes a signed-in ChatGPT account's always-on agents in the
existing side-chat launcher. Each dot keeps its own avatar, unread/read state,
bounded message history, activity/link cards and reply-in-progress state. A
working reply can raise a `dot_message` notification; selecting it opens the
matching dot panel.

The host polls through private ChatGPT web APIs with bounded backoff and caches
state on `globalThis` only. If the private API is unavailable, the feature hides
or reports unavailable without breaking the main workspace. The assistant must
never send to a dot unless the user supplied the message to send.

Owners: `lib/dots/`, `app/api/dots/`, `components/dots/`, task-notification
main/preferences modules and `dots:open` preload/main wiring.

Verify: `bun run verify:dots`, notification verification, typecheck and a real
signed-in dot reply/notification. Private API fixtures are not account proof.
