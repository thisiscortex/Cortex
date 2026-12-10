# Data, Persistence & State Management Architecture

> **Wikilinks**: [[INDEX]] | [[architecture_and_runtime]] | [[local_engines]] | [[mcp_and_skills_system]]  
> **Tags**: `#core/state` `#core/persistence` `#security` `#data-paths` `#posix-permissions`

## 1. Overview & Purpose
Cortex operates under a strict **Local-First Data Architecture**. It establishes clear boundaries between data owned by external Provider CLIs, application state owned by Cortex, and browser profile data owned by Electron/Chromium.

This document details storage paths, file formats, POSIX file permission modes, environment variables, secret redaction rules, and state isolation between Development and Packaged Production environments.

---

## 2. State Roots & System Data Hierarchy

```text
Cortex Data Architecture
├── Cortex State Root (CORTEX_PROJECT_DIR / ~/.cortex-ai-sessions)
│   ├── settings.json                       (Global settings - POSIX 0600)
│   ├── native-automations.json            (Scheduled task persistence - POSIX 0600)
│   ├── postiz.local.env                   (Postiz add-on configuration - POSIX 0600)
│   ├── claude-cli-login.log               (Claude CLI login log - POSIX 0600)
│   ├── cortex-builder-assistant-bridge.json(Builder bridge descriptor - POSIX 0600)
│   └── voice-stt/                          (Local STT Python virtualenv - POSIX 0700)
├── Provider-Owned State Roots
│   ├── ~/.claude/projects/                (Claude Code JSONL transcripts)
│   ├── ~/.codex/sessions/                 (Codex JSONL/ZST rollouts)
│   ├── ~/.gemini/antigravity/             (Antigravity agent history)
│   ├── ~/.gemini/antigravity-cli/         (Antigravity CLI transcripts)
│   ├── ~/.grok/                           (Grok Build sessions)
│   └── ~/.kimi/                           (Kimi Code sessions)
└── Electron userData Root
    ├── Chromium persistent partition      (persist:cortex-internal-browser-native)
    ├── internal-browser-history.json      (Browsing history - Max 5,000 items)
    ├── internal-browser-action-recordings.json (Macro recordings - Max 80 items)
    ├── ai-trader-native-storage.json      (AI Trader storage - POSIX 0600)
    └── ai-trader-screenshots/             (Chart analysis images - POSIX 0700)
```

---

## 3. Detailed Path Inventory & Ownership Rules

### A. Cortex Support Directory (`STATE_DIR` in `lib/paths.ts`)
The root application support directory resolution logic in [`lib/paths.ts`](file://<repo-root>/lib/paths.ts):
```typescript
// Resolution logic in lib/paths.ts
export const STATE_DIR = process.env.CORTEX_PROJECT_DIR || process.cwd();
```
- **Packaged Production App**: `~/.cortex-ai-sessions` (set via `CORTEX_PROJECT_DIR` in [`electron/main.js`](file://<repo-root>/electron/main.js)).
- **Development Mode**: Defaults to the repository root (`process.cwd()`). Development mode intentionally never reads the packaged app's `~/.cortex-ai-sessions.env`.

#### Critical State Files:
1. **`settings.json`**: Global user preferences (Theme, Font scale, Default provider, Selected model, Permission mode). Mode `0600`.
2. **`native-automations.json`**: Persistence file for native scheduled tasks (Cron schedules and timers). Mode `0600`.
3. **`claude-cli-login.log`**: Log tracking Claude CLI login flow events (bounded size, POSIX mode `0600`).
4. **`cortex-builder-assistant-bridge.json`**: Token Descriptor file enabling communication between Cortex and Builder Assistant (POSIX mode `0600`).

### B. Provider-Owned State Roots
Cortex reads and parses historical sessions from external provider directories but **never rewrites their schemas**:
- **Claude Code**: `~/.claude/projects/<project-slug>/*.jsonl`
- **Codex CLI**: `~/.codex/sessions/**/rollout-*.jsonl[.zst]`
- **Antigravity**: `~/.gemini/antigravity/...` and `~/.gemini/antigravity-cli/...`
- **Grok Build**: `~/.grok/sessions/**/*.jsonl`
- **Kimi Code**: `~/.kimi/sessions/**/{wire,context}.jsonl`

### C. Electron Browser & Native Data Roots
Browser profile paths are resolved per platform in [`electron/main.js`](file://<repo-root>/electron/main.js):
- **macOS**: `~/Library/Application Support/Cortex/internal-browser`
- **Windows**: `%APPDATA%\Cortex\internal-browser`
- **Linux**: `~/.local/state/cortex/internal-browser`

The `Electron userData` directory owns:
- Persistent Chromium Partition: `persist:cortex-internal-browser-native` (manages Cookies, LocalStorage, Web Cache).
- Virtual Environment STT: `voice-stt/` (isolated Python 3.12 environment for MLX/OpenAI Whisper). Mode `0600` `release-provisioned` marker file records readiness profile.
- AI Trader Storage: `ai-trader-native-storage.json` (mode `0600`) and image directory `ai-trader-screenshots/` (mode `0700`).

---

## 4. Primary Implementation Files & Symbol Map

| Module | Absolute Path | Key Symbols & Responsibilities |
|---|---|---|
| Paths Module | [`lib/paths.ts`](file://<repo-root>/lib/paths.ts) | Exports `STATE_DIR`, `DATA_DIR`, `SCRIPTS_DIR`, validates environment overrides. |
| Global Settings | [`lib/settings.ts`](file://<repo-root>/lib/settings.ts) | `getSettings()`, `updateSettings()`, reads and writes `settings.json`. |
| Session Persistence | [`lib/sessions.ts`](file://<repo-root>/lib/sessions.ts) | `listSessions()`, `getSession()`, parses provider transcript files. |
| Local LLM Runtime | [`lib/local-llm-runtime.ts`](file://<repo-root>/lib/local-llm-runtime.ts) | Manages state and isolated home directory for Local LLM harness. |

---

## 5. Security Boundaries & Secret Redaction Rules

1. **No Secrets in Transcripts**:
   - API Keys (OpenAI, ElevenLabs, Claude Token, Exchange API Keys) must never be injected into raw user prompt text or written into JSONL transcript files.
   - Loopback bridge tokens exchanged between Electron Main and Next.js exist only in process RAM or mode `0600` descriptor files.

2. **File Permissions Enforcement**:
   - Files storing sensitive credentials or tokens must enforce POSIX mode `0600` (owner read/write only).
   - Sensitive chart screenshot directories (`ai-trader-screenshots/`) enforce POSIX mode `0700`.

3. **UI Masking & Redaction**:
   - In API Key or Postiz credential forms, secret values are automatically masked upon returning to the Renderer. Values cross back into draft fields only after explicit user confirmation (**Grab values** / **Save**).

---

## 6. Verification & Audit Commands

```bash
# 1. Typecheck TypeScript across paths and persistence modules
bunx tsc --noEmit

# 2. Audit POSIX permissions of local state directory (macOS/Linux)
ls -la ~/.cortex-ai-sessions/

# 3. Run conversation project state verification script
bun run verify:conversation-project
```
