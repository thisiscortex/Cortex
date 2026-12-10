## Session workbench ownership

The main renderer's secondary workspace is a session-keyed tab host rather than
global Browser/Terminal booleans. `lib/session-workbench.ts` owns the process-
memory tab registry; `components/session-workbench/` owns the tab strip,
Browser-New-page tool menu and resource adapters. Navigation swaps the visible owner while hidden
owners keep their in-process state. File and side-chat presentation stays in
renderer memory; terminal PTYs and browser pages enforce the same owner across
preload/IPC and the private Next-to-Electron browser bridge. Draft-to-durable
adoption moves the tab registry, Browser pages/context, terminal PTYs and file
targets together before the durable workbench mounts.
Electron's explicit Window menu owns Workbench accelerators so they also work
while a native Browser `WebContentsView` has focus. Renderer focus is reported
with the exact Workbench owner; native Browser focus is resolved from the
owning page. Tab close returns to the existing renderer lifecycle, while a
close shortcut outside Workbench stays in Electron and requires confirmation.

Internal Browser cookies, extensions and OAuth storage still belong to the one
product Chromium partition. Page ownership is a visibility/action boundary,
not a second login profile. Agent browser requests derive their exact
provider-qualified workbench owner from the validated session capability;
renderer requests carry the active workbench
owner, and Electron uses request-local owner state so concurrent background
turns cannot overwrite a process-global current owner. Native view bounds,
selected elements, attached context and retained diagnostics use that same
owner. Renderer-initiated checkout/OAuth/key-setup flows carry the active
workbench owner; product-owned background pages remain outside session tabs.
The renderer appends bounded hidden workbench metadata to local turns. This is
recognition context, not authority: it contains tab state, terminal shell/cwd
and file path/line, never terminal buffers or preview bytes. Metadata values are
JSON-quoted as untrusted data. Typed sends capture the owner before asynchronous
context reads; realtime voice forwards the same bounded block to both speech and
durable executor prompts.

Realtime startup orientation has a separate host-owned process cache in
`lib/voice/context/startup-memory.ts`. Voice-active prewarm binds the
provider session and canonical directory before scheduling a bounded,
tool-disabled ephemeral Codex summary. Speech start consumes only a matching
transcript revision, otherwise using bounded early/recent excerpts immediately.
Generation does not resume the source provider thread, take its writer lease or
append synthetic transcript turns. Host task state and approval gates remain
authoritative; semantic memory is historical data. Live summary replacement is
not enabled by this implementation.

Ordinary voice has two independently paced return paths: WebRTC media and HTTP
metadata. Ordinary clients preserve complete native audio and transcript
chunks; metadata does not mute or reopen output. The nonce acknowledgement
(`result-playback-ready.ts`) remains compatibility for older clients only. The replay generator checks
for events published during suspended yields, including final close/recovery.
`realtime-turn-health.ts` diagnoses stalled input/reply/router turns using quiet
capture and RTP observations; the server atomically refuses recovery during
active/queued work. Composer reconnect preserves manual audio controls and chat
identity without replaying partial work. `realtime-input-device.ts` separates
unrelated topology notifications from actual microphone changes; replacement
ownership prevents stopping a reused sender track or resurrecting capture after
Stop. These ordinary-call policies do not alter isolated phone media.

Product identity is resolved before either runtime starts. The shared contract,
selection precedence, packaging boundary, and extension lifecycle are defined
in `PRODUCT_VARIANTS.md`. Cortex and W3I share the layers below but never share
Electron `userData`, Chromium partitions, mutable state roots, single-instance
locks, updater identity, or product-only extensions.

