### `GET /api/session/recent`

Returns a no-store, mtime-descending list of existing local sessions merged
across all seven `EngineKind` providers. `limit` defaults to 20 and is clamped to
100. Each entry is `{ provider, slug, sessionId, title, mtime }`; an unavailable
provider is skipped instead of failing the whole list. The main-window shortcut
does not use this route as a fallback: with no eligible focus it opens a blank,
provider-only HUD draft. The HUD fetches this list lazily only for its
provider/session switcher.

