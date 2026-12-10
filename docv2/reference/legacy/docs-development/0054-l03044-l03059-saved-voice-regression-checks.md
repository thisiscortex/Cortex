### Saved voice regression checks

`bun run verify:voice-history-navigation` covers A→B→A, delayed stale responses,
current-call suppression, protected lock/unlock and renderer remount.
`bun run verify:voice-session-opening` includes private archive durability,
paging, wrong-project denial, provider-home isolation and transcript ordinals.
`bun run verify:chat-lock` includes encrypted speech capture, readonly append,
write-window crash recovery, reseal and Remove Lock restoration. Run typecheck.
Native acceptance must also reopen a real disposable provider chat and reload
the renderer, inspect saved speech and speaker badges, and prove another chat
does not display those rows. A badge indicates voice provenance, not an
acoustic success assertion.

Isolated snapshot exclusion `/voice-history/` is root-anchored: it must omit
private runtime data while retaining `components/voice-history/` UI source.
`verify:build-isolated-test` exercises actual rsync for that boundary.
