---
name: builder-browser
description: Navigate, inspect, and read pages in Cortex Builder's private browser using Builder-scoped browser tools.
---

## Always

Use only the `cortex_builder` browser tools for a Builder conversation. Never substitute Cortex `/api/internal-browser`, a provider-owned browser, or an external browser. Re-read browser state after navigation or interaction.

## Details

Call `browser_snapshot` first to read Builder's current browser state.

Use `browser_action` for the bounded Builder action vocabulary: navigation, selected-context inspection, diagnostics, and history. After navigation, call `browser_action` with action `page-content` before answering questions about the active page; it returns bounded, redacted DOM and visible text.

Builder's browser has its own Electron profile. Do not claim that Cortex browser cookies, storage, extensions, or wallet state are available in it. Do not invent page automation, recording/replay, device-emulation, extension, wallet, or profile-destruction actions that the Builder tools do not expose.

If `clear-data` or a wallet flow opens Builder-owned UI, report the pending UI state and let the user complete it there. Never treat model or voice text as approval.
