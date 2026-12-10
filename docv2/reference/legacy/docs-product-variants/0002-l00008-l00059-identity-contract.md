## Identity contract

`ProductProfile` is the only source for package/product names, bundle ID,
Electron `userData`, writable state directory, Chromium partition, release
repository/tag/artifact names, branding assets, and OS metadata. Profiles are
checked in as `products/cortex/profile.json` and `products/w3i/profile.json`.
`productName` remains the technical bundle/executable identity (`W3I.app` and
`W3I.exe`); `marketingName` is the name shown by the OS and in the workspace
(`Web3Intelligence`). Electron Builder uses the marketing name for macOS bundle
metadata and Windows executable version information while `executableName`
keeps the bundle path stable. The macOS `afterPack` hook adds localized display
metadata before signing. The Windows installer reads the packaged profile for
shortcut labels. Neither display-name path changes `appId`, `userData`, the
state directory, or release asset names.
Windows shortcuts also store that exact `appId` as their AppUserModelID; the
installer and packaged notification adapter register the corresponding per-user
display name. Cortex and W3I notification identities remain separate, including
when a legacy shortcut needs repair.
Historical `CORTEX_*` environment variables and protocol names remain
compatibility interfaces; they do not select a product or permit shared state.

Fincept Terminal (`fincept-terminal`), Vibe-Trading (`vibe-trading`), and fomo
(`fomo`, app repository `thisiscortex/w3i-fomo`) are W3I-only catalog apps.
Their hosted and app-owned listing templates declare `products: ["w3i"]`;
default/Cortex catalog requests omit them and W3I opts in with `include=w3i`.
Their app IDs and signed package tracks remain compatible across the fomo
repository rename. AG-UI/MCP, site bridge, and native App API 1.5 confirmation
are shared host infrastructure, so their presence on `main` does not make these
apps Cortex products. The native confirmation title uses the running Electron
app name. Meta setup, its connection gate, and setup errors use the active
profile’s `marketingName`; its sign-in instructions use `browserName`.

The resolver selects exactly one product in this order:

1. explicit `APP_PRODUCT_ID` from CI or a local launcher;
2. immutable `resources/product-profile.json` in a packaged application;
3. a configured noncanonical development identity;
4. the `w3i-main` checkout name for local development;
5. Cortex for `main` and the fail-safe fallback.

`scripts/electron-dev.js` resolves once and passes the resulting environment to
both Next and Electron. Electron main also passes that resolved ID to the
workspace preload through a BrowserWindow argument; preload rejects a missing
or invalid ID rather than silently defaulting to Cortex. Packaged builds bake
the selected profile during `afterPack`; packaged runtime never needs Git or a
branch name.

The main workspace renderer remains context-isolated with Node integration
disabled. Its trusted preload is intentionally unsandboxed because it loads the
checked-in product registry before exposing its fixed renderer bridge; that
does not grant Node access to renderer content.

