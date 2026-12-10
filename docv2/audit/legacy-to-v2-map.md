# Legacy section to v2 owner map

This map is for migration/review. It does not make V2 authoritative before the
gates in [`migration-plan.md`](migration-plan.md) are complete.

## `docs/FEATURES.md`

| Legacy section | V2 owner |
| --- | --- |
| Skill installation; MCP/plugins/apps/skills | MCP/skills/plugins and CLI-Anything cards |
| Tool-call descriptions | Markdown and tool rendering |
| Filtered error reporting | Observability |
| macOS architecture support | Install/update/release |
| Workspace/navigation | Catalog, project organization, Quick terminal, browser |
| Local agent sessions | Session lifecycle plus `providers/` |
| Transcript/composer | Streaming, composer, Markdown/tools, file viewer |
| Models/reasoning/skills/commands | Providers, MCP/skills, response styles, Brains |
| Permission modes/approvals | Approvals |
| Goals | Goals |
| Steering/Stop | Steering and Stop |
| Local LLM setup | Local provider, provider auth/updates |
| Provider authentication | Provider files, provider auth/updates |
| Web/Cowork conversations | Web conversations, Continue-in-CLI, web sources |
| Internal Browser | Internal Browser |
| Extensions | Extensions |
| Wallet | Wallet |
| Computer control | Computer control and pointer context |
| Action macros/HUD | Action macros and Chat HUD |
| Git review | Git review |
| Knowledge/search | Knowledge and search |
| Usage/quota | Usage and quota |
| Fixable errors | Self-debug and runtime warnings |
| WhatsApp/Telegram | Messenger autoreply, Accountant, Reflex |
| App Store/add-ons | App Store, manifest runtime and app cards |
| Quick terminal | Quick terminal |
| Appearance/accessibility/layout | Theme and layout |
| About/update/install/release | Install/update/release, product variants |
| Non-features/limits | Owning feature/provider Boundaries section |
| W3I Fincept | Product variants plus external finance-app playbook |

## `docs/ARCHITECTURE.md`

| Legacy content | V2 owner |
| --- | --- |
| System shape/processes | `architecture/system-shape.md` |
| Runtime modes/product isolation | Runtime modes, product variants |
| Renderer/workbench ownership | Session/project/browser/terminal cards |
| Route/service architecture | Owning feature plus generated routes |
| Local turn/provider abstraction | Turn lifecycle and `providers/` |
| Prompt/context layers | Provider context contract/matrix |
| Signed/hosted App Store boundary | App Store and manifest runtime |
| Electron ownership | Electron shell plus owning native feature |
| Sidecars | Messenger/remote-control/product cards |
| Data/state | State ownership plus feature store owner |
| Trust/safety | Trust boundaries |
| Performance pressure/history | Focused audit/benchmark, not core architecture |

## `docs/PROVIDERS.md`

| Legacy content | V2 owner |
| --- | --- |
| Provider/source distinction | Providers index and web sources |
| Established-provider matrix | One file per provider plus context matrix |
| Context/compression | Context contract/matrix and compression feature |
| Shared Engine contract | Providers index and turn lifecycle |
| Claude/Codex/Local/Antigravity/Grok/Kimi | Matching provider file |
| Meta Muse | Separate Meta API and Muse files |
| Models/goals/steering/transcripts | Owning session feature cards |
| Web/desktop sources and archive | Web sources, web conversations, Continue-in-CLI |
| Product capability bridges | Owning app feature card |

## `docs/INTERFACES.md`

- Exact route/method inventory → generated `audit/generated/http-routes.md`.
- Payload/status semantics → owning feature plus route source/test.
- Local NDJSON stream → transcript streaming and turn lifecycle.
- Electron preload/native commands → Electron shell plus owning feature.
- Internal Browser commands → browser/extension/wallet cards.
- App/Builder/voice/product protocols → corresponding feature card.
- Compatibility/checklists → verification card or specialized playbook.

The duplicated automation paragraphs are removed rather than migrated twice.

## `docs/DATA_AND_STATE.md`

- Root/product/provider/Chromium separation → architecture state ownership.
- Secret/egress rules → trust boundaries, privacy/egress, observability.
- Feature stores/caches → owning feature card.
- Environment-variable catalogs → generated/config reference in a later phase;
  do not copy the omnibus table by hand.

## `docs/CODEBASE_MAP.md`

- Task routing → feature and provider indexes.
- Coarse directories → `source/README.md`.
- Exact files → generated file inventory.
- Verification scripts → owning feature and verification contract.
