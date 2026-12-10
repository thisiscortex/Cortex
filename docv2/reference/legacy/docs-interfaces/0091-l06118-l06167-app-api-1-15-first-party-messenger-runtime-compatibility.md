### App API 1.15: first-party messenger runtime compatibility

`whatsapp-autoreply` and `telegram-autoreply` use the existing artifact install
strategy and lifecycle endpoint. Runtime discovery is disk-only and requires an
installed receipt, matching manifest id and `runtime/messenger-runtime.json`
(schemaVersion 1, platform, fixed bot entry; WhatsApp also declares a contained
packaged browser executable). Missing/unsafe runtime refuses Start with guidance
to Install/Repair; there is no Core source fallback. Install does not Start.
Update/Repair/Uninstall serialize with Start and wait for process-group cleanup;
failed replacement uses the existing engine rollback. Legacy flag-only uninstall
drains the old sidecar and clears the flag without deleting login or workspaces.
`PATCH /api/settings` cannot manufacture an installed messenger receipt or
remove a package by flipping a flag.

Each manager-bound private child channel accepts
`{type:"messenger-session-update",requestId,key,entry}` and replies
`{type:"messenger-session-result",requestId,ok}`. Telegram keys are
`telegram:<numeric id>`; WhatsApp keys remain existing contact/group ids. Entry
fields are bounded and projected, with supported provider/sessionId/name and
optional slug/companySlug/groupId. The host writes one key into the latest map
and rejects malformed map content. No public IPC/HTTP mapping write endpoint or
arbitrary filesystem/command input is added. Existing password, Stop and
Accountant group-refresh IPC retain their contracts.

App API 1.16 adds the first-party AI Trader payload compatibility path. Native
App Store lifecycle accepts status/install/update/repair/uninstall; its existing
bridge token and native disclosure remain required. The workspace-only
`ai-trader-lifecycle` IPC accepts those mutation actions through the native
controller; the preload adds `aiTrader.lifecycle`. Utility teardown waits for
the owned child exit and refuses replacement on timeout. Late replies from an
older generation cannot reach a newer child. Runtime ABI 1 requires the
unchanged reviewed 1.0.148 payload plus a bounded SHA-256 file inventory.

App API 1.17 adds optional managed-service `portAllocation: "host"`. The host
selects ports only inside the stable 16-port lease block for the active product
and package trust mode, records the exact service ports in install state, and
restores the previous recorded ports during failed-update rollback. A manifest
using this field must declare `cortexApiRange >=1.17 <2`; an omitted field keeps
the legacy `portRange` behavior.

Intel Whisper package repair also selects Numba 0.60.0 / llvmlite 0.43.0
with CPython 3.10–3.12 Intel wheels, avoiding LLVM source builds. ARM/Linux
keep their existing dependency resolution.

Renderer request ownership: SessionsApp Cortex Reflex reconciliation and BotControl subscribe to one `/api/subscriber` GET owner (3 s enabled, 20 s idle/failure); manual toggle refresh joins pending work. Handler discovery is cached until installed-products changes or focus, with unchanged extension identities preserved. App program status snapshots share pending reads and a cache that expires 500 ms before the 10 s polling interval, invalidated by install state or focus; the 10 s revalidation also observes external `program.status` heartbeats. A writer invalidating a pending read triggers a serialized fresh read. Catalog focus/visibility events join an ongoing walk rather than queueing a duplicate.

Subscriber read validation still reaches both consumers; BotControl compares provider/email/error/action values before dispatch, preserving manual optimistic-state repair and notification timestamps. LocalPanel binds project callbacks at a memoized row boundary and supplies each row only its own durable or pending-draft selection key and matching CWD; selection, project changes and provider policy updates still invalidate the row. Read-only behavior is unchanged, with stable provider predicates.

CallBot accepts `POST /api/appstore/install` with `{ productId: "callbot", action: "update" }`. The existing subscription and platform gates apply. The response/polling status uses `op: "update"` with the existing progress/state/log contract. An already-current release completes successfully without running the installer.

