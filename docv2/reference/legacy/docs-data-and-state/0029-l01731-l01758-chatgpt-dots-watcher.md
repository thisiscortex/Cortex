## ChatGPT Dots watcher

`lib/dots/watcher.ts` keeps one `globalThis` (`cortex.dotsWatcher`) cache per
Next process: the account's dots, the newest 60 messages of each DM room,
seen message ids (at most 2,000, for notification dedup), pending-reply and
panel-viewing leases. Nothing is written to disk; ChatGPT stays the owner of
the dot and its history. The first read of a room only sets a baseline, so
existing history never notifies. Cadence is 2.5 s while a panel is open, 4 s
while a reply is expected, 15 s otherwise, 2 min without a dot or login, with
backoff to 60 s on errors. A renderer renews a dot's viewing lease (6 s) only
while that dot's panel is open in a visible, focused window; a panel left open
behind other apps neither suppresses notifications nor marks replies read.
The renderer keeps the newest seen dot reply per
dot in `localStorage` `cortex.dots.lastSeen.v1` (`{dotId: createdAt}`) for the
unread badge; a dot seen for the first time starts read.
Side-chat launcher visibility is the renderer-local boolean
`cortex.dots.showBubble.v1`. Settings and the bubble's right-click **Hide GPT
Dot** action update the same key; hiding it does not stop the watcher or system
notifications.

Remote web-chat HTML previews live only in the Next process on
`globalThis[Symbol.for('cortex.webArtifacts')]`. The registry stores exact
assistant HTML plus a bounded display title, keyed by SHA-256 over the popup
conversation/message identity and bytes. It retains at most 64 entries, 16 MiB
total and two hours, with access-order eviction; nothing is written to disk or
provider history. The served page receives a CSP sandbox and no Cortex bridge,
cookies, cwd, transcript, provider token or Internal Browser capability.

