## Intel capability guards

`GET /api/about` already returns `runtime.platform` and `runtime.arch`; renderer
platform notices read those fields rather than guessing the CPU from a browser
user-agent. `lib/platform-support.ts` centralizes the Intel restrictions.
`POST /api/appstore/install` and `POST /api/appstore/apps/[id]/install` reject
Intel install/update of CapForge, CallBot or Call Audio (and supported legacy
repair actions) with HTTP 422,
`code: unsupported_platform`, and an Apple Silicon reason before any runtime
package download. Uninstall/cancel remain available. The local voice capability
reports unavailable Pocket TTS with the same reason; hosted PCM is independent.
Call Audio production doctor returns `unsupported_platform` on x64 before
artifact/device probes.

Builder Cortex manifests declare both architecture app-zips with distinct
`app-arm64`/`app-x64` result keys; all required macOS artifacts must be validated
before the publish child receives a token. Each embedded version is checked, and the actual app CFBundleIdentifier must
match the compiled target identity gate. Host product/state overrides do not
reach a source build.
Release uploads remain drafts until all validated assets are present. Existing
published tags cannot be rewritten by the local/Builder drivers.

