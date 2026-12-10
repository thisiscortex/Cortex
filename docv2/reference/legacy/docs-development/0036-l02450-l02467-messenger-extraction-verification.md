### Messenger extraction verification

Set `CORTEX_MESSENGER_SOURCE_ROOT` to the sibling
`cortex-messenger-runtime` owner checkout. Build both local platform artifacts
with its `scripts/build-release.mjs`, then run `bun run verify:messenger-runtime`,
`verify:telegram-autoreply`, `verify:sidecar-lifecycle`, `verify:accountant`,
`verify:appstore-engine`, `verify:appstore-api-version`, `verify:support-bundle`,
`verify:dependency-locks`, and typecheck. These checks use isolated synthetic
login/state; do not start/restart the user’s existing dev app or send real
messages. Owner archives must contain no user state. Core support inventory
ships `bot/` with whatsapp-web.js and qrcode-terminal for free WhatsApp auto-reply,
with whatsapp-web.js pinned to upstream commit `064a3d5` by tarball URL until a
release carries its fix for WhatsApp Web renaming message-id `_serialized` to `$1`
(without it group lookups and media downloads fail with an opaque "r"),
and must contain neither Telegram source nor teleproto.
A registry release and real-account QR/2FA/DM/Accountant qualification are
separate evidence; no simulated client proves them.

