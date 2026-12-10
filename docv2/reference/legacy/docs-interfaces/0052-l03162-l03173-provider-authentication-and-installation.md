### Provider authentication and installation

| Route family | Methods | Responsibility |
|---|---|---|
| `/api/claude-cli/status`, `/login` | GET; GET/POST | Claude CLI readiness and authentication. Status uses an asynchronous, coalesced CLI probe, a 60-second successful-status cache and uncached negative/error results; response shape and 200/500 semantics stay the same. Login `POST` supports `start`, authorization-code `input`, and `stop`. Every login snapshot includes server-selected `browserMode: internal\|external`: Apple Silicon (including Rosetta) and Linux use internal navigation and automatic callback capture; Windows and Intel Macs use the external browser and pasted-code submission or CLI completion. An x64 Mac's bounded `hw.optional.arm64` probe distinguishes Apple Silicon; probe failure selects external. The CLI opener is suppressed to avoid duplicate launches. The bounded stop `reason` values distinguish failed-popup recovery from ordinary cancellation without accepting arbitrary log content. |
| `/api/codex-cli/status`, `/login` | GET; GET/POST | Codex CLI readiness and authentication. Status uses the asynchronous, coalesced helper, a 60-second successful-status cache and uncached negative/error results; response shape and 200/500 semantics stay the same. |
| `/api/cli-updates` | GET, POST | Check or explicitly update Claude, Codex, Antigravity, Grok, and Kimi CLIs. |
| `/api/antigravity-cli/status`, `/login`, `/install` | GET; GET/POST; GET/POST | Antigravity CLI lifecycle. |
| `/api/grok-cli/status`, `/login`, `/install` | GET; GET/POST; GET/POST | Grok CLI lifecycle. |
| `/api/kimi-cli/status`, `/login`, `/install` | GET; GET/POST; GET/POST | Kimi Code CLI readiness, JSONL device-login session lifecycle, and installation through Moonshot's fixed official bootstrap script (which installs `uv` before Kimi). Status and login responses use `purchaseRequired: true` for Kimi's upstream `402 Payment Required` model probe, including Kimi ACP's equivalent empty-model response when a valid Kimi OAuth credential exists, so the renderer can request a paid plan without rendering raw CLI output. |
| `/api/claude-desktop/status`, `/open` | GET; POST | Claude Desktop discovery and launch. |

