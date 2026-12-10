### Hosted services, auth, and catalogs

| Variable | Purpose |
|---|---|
| `SHOP_WEBSITE_URL` | Hosted Store/Cortex Reflex registration base URL |
| `CORTEX_FEEDBACK_URL` | Optional Send feedback endpoint override; defaults to `${SHOP_WEBSITE_URL}/api/feedback` |
| `SOCKET_SERVER_URL`, legacy `SOCKET_URL` | Cortex Reflex Socket.IO server |
| `SOCKET_SHARED_SECRET`, `RESUME_USER_EMAIL`, internal legacy `CLAUDE_USER_EMAIL` | Cortex Reflex authentication/account scope |
| `NEXT_PUBLIC_APP_STORE_LISTINGS_URL_OVERRIDE` | Client-visible Store catalog override |
| `ALLOW_APPSTORE_MOCK` | Permit mock Store listings in production-like testing |
| `APP_STORE_SUBSCRIPTION_URL` | Optional hosted subscription-service endpoint override; defaults to `${SHOP_WEBSITE_URL}/api/appstore/subscription` |
| `APP_STORE_PACKAGE_REGISTRY_URL` | Signed package registry endpoint; defaults to `https://www.thisiscortex.com/api/appstore/registry/v1` |
| `APP_STORE_REGISTRY_TRUSTED_KEYS_JSON` | Additional/overriding Ed25519 public keys for controlled deployments and tests; production trust includes compiled public keys |
| `CORTEX_APPSTORE_REGISTRY_CACHE_ROOT` | Registry-cache root override for isolated verification |
| `CORTEX_APPSTORE_REGISTRY_ALLOW_LOOPBACK_HTTP` | Test-only exact `1` allowance for loopback HTTP registry/package fixtures; non-loopback sources remain HTTPS-only |
| `APP_STORE_GITHUB_SOURCE_TOKEN_URL` | Optional hosted source-token endpoint override; defaults to `${SHOP_WEBSITE_URL}/api/github/source-token`. Used for Cortex Builder source access and for signed registry packages hosted in a private repository; Callbot install uses its public prebuilt distribution and does not call this endpoint. |
| `CORTEX_PUBLIC_REPO` | Public distribution repository override |
| `CORTEX_SOURCE_REPO` | Authenticated/private installer source repository override |
| `CORTEX_VERSION` | Installer release-tag pin |
| `SOURCE_REPO` | Source `owner/repo` recorded in cross-repository Release metadata; defaults to `PUBLISH_REPO` for same-repo operator releases |
| `PUBLISH_REPO` | Single `owner/repo` artifact destination required by the local macOS release script |
| `PUBLISH_TARGET` | Existing branch/commit in `PUBLISH_REPO` used to create its tag; Builder uses the initialized distribution default branch |
| `BUILD_DMG` | `1` adds the pinned public `Cortex-Installer.dmg` asset; default `0` |
| `GH_BIN` | Optional GitHub CLI executable override for Cortex Builder (tests and unusual installs); otherwise `findGhBin()` probes `~/.local/bin`, Homebrew and PATH |
| `CORTEX_BUILDER_DISTRIBUTION_REPO` | Optional non-secret Builder destination-name override; default is `cortex-ai-sessions-dist` under the authenticated personal account |
| `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDE_CODE_OAUTH_CLIENT_ID` | Provider/evaluator authentication inputs |

