### Offline / network unavailable

When the machine has no network connection, a floating banner at the top of the
window says "You're offline". It can be dismissed for that outage, returns on
the next one, and shows a short "Back online" confirmation after reconnecting.
It follows Chromium's link state (`navigator.onLine`), so a connected network
without internet access does not show it.

A Codex send that fails because the provider cannot be reached (Codex's
"workspace routing discovery failed", DNS/connect failures such as
`ENOTFOUND`, "error sending request", "network is unreachable") is reported as
`network_unavailable` with a plain "No internet connection" card instead of the
raw CLI sentence. The card tracks the connection live and says when to send
again. Sending a new message in a local agent chat clears the previous send's
error card (any send failure, not only this one), so the new turn is visible; a
failed session load keeps its recovery card. Neither the card nor the error offers AI repair or diagnosis: neither can
run offline. The raw provider sentence stays in the server log. The 401,
cancelled and account-changed workspace routing failures keep their own wording
so login recovery still triggers.

