---
name: cortex-app-development
description: Customize Cortex or design a Cortex App Store app/add-on — distinguish preferences, Store integration, and Cortex Builder release work before choosing a stack.
---

## Always

Do not treat "custom Cortex" as Claude configuration by default. If the user means a Cortex App Store product, do not guess React/Vue, describe the Store as self-service, or promise deployment. Questions such as "what should I build?" or "where should I start?" are product discovery: answer from this guide without inspecting the filesystem. Only after the user asks to implement host code in a Cortex source workspace, use `lib/appstore.ts` as the single catalog and product-lifecycle routing entrypoint.

## Details

First distinguish the user's intent:

- A personal preference such as theme, layout, keybindings, or provider behavior is a Cortex setting, not an App Store product.
- An App Store `addon` runs as part of Cortex; an App Store `app` has a product-owned UI or runtime. Both require explicit catalog metadata and a supported install/open/status/uninstall lifecycle — a remote display listing alone does not create that support.
- Cortex Builder is itself a standalone App Store app for developing and releasing a selected source repository. It is not a generic Cortex App Store SDK and does not turn an arbitrary React/Vue project into a Store listing.

After an explicit App Store implementation request in a workspace that contains Cortex source, read `lib/appstore.ts` first. Use its `ProductKind`, installer modes, known product IDs, and existing entries to select a real pattern before editing. If that file is absent, do not search outside the current workspace or ask for the Cortex repository just to answer discovery questions; use this guide to explain the product choices, and mention the source-workspace requirement only when the user asks to implement the host integration. For crypto work, compare the existing AI Trader, Dopamine Trading, and Crucix products so the user does not receive a duplicate or weaker design.

Ask only for product choices the repository cannot answer, such as the user's goal, live-data source, whether the app observes or can transact, and the desired risk/approval boundary. If implementation is requested, follow the chosen entry from `lib/appstore.ts` to its owning implementation, then preserve its state ownership, credential boundary, install progress/readback, uninstall behavior, and packaged-asset verification.

This guide contains stable discovery rules only. Read current catalog, source, installer, entitlement, and runtime state from their owning code or tools before claiming that an app can be installed, opened, published, or deployed.
