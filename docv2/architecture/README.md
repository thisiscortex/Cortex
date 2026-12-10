# Architecture index

Read an architecture file only when the change crosses a feature boundary.

- [`system-shape.md`](system-shape.md): processes and ownership
- [`runtime-modes.md`](runtime-modes.md): web dev, Electron dev and packaged app
- [`turn-lifecycle.md`](turn-lifecycle.md): local chat request to persisted result
- [`trust-boundaries.md`](trust-boundaries.md): prompt, MCP, IPC and secrets
- [`state-ownership.md`](state-ownership.md): provider, Cortex, shared and Chromium state

Feature-specific behavior belongs under `features/`; provider transport belongs
under `providers/`. This directory does not duplicate route catalogs or file
inventories.

Detailed legacy material is available by heading in the lossless
[`ARCHITECTURE.md` reference index](../reference/legacy/docs-architecture/README.md).
