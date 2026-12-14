import os from 'os';
import path from 'path';
import fs from 'fs';
import { execFileSync, execSync } from 'child_process';
import { ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';

/**
 * Filesystem locations the app reads from. Centralised so the bot and the
 * Next route handlers agree on where shared state lives.
 */

// The data dir of the app this server belongs to. Electron passes it (see
// appDataDir in electron/main.js), because a development build installs under
// its own product name and must not write over the released app's state. The
// default keeps a source run on W3I's product-owned path. W3I must not reuse
// Cortex's state, including replaceable tool checkouts and voice runtimes.
export const CORTEX_DATA_DIR = process.env.CORTEX_DATA_DIR
  || path.join(os.homedir(), ACTIVE_PRODUCT_PROFILE.stateDirectoryName);
export const CORTEX_CONFIG_FILE = `${CORTEX_DATA_DIR}.env`;
// Cortex-managed local-provider API keys. Provider OAuth stores remain owned
// by their CLIs; these files only supply an explicit per-app override.
export const PROVIDER_AUTH_DIR = path.join(CORTEX_DATA_DIR, 'provider-auth');
// One folder per MCP server the user created with the mcp-creator skill.
export const USER_MCPS_DIR = path.join(CORTEX_DATA_DIR, 'user-mcps');

// Native Claude and Antigravity CLIs can replace themselves during routine
// commands. Cortex deliberately owns those replacements through its explicit,
// turn-locked update flow, so ordinary probes, logins, and turns opt out.
export const CLAUDE_NO_AUTO_UPDATE_ENV = { DISABLE_AUTOUPDATER: '1' } as const;
export const AGY_NO_AUTO_UPDATE_ENV = { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' } as const;

// Where the local Claude CLI stores per-project session transcripts.
export const PROJECTS_DIR = path.join(os.homedir(), '.claude', 'projects');
// Where every running Claude Code process (terminal, Claude Desktop, remote-control
// children) records `<pid>.json` with the session it holds.
export const CLAUDE_LIVE_SESSIONS_DIR = path.join(os.homedir(), '.claude', 'sessions');

// Where the local Codex CLI stores rollout transcripts.
function isolatedSessionCatalogCodexSessionsDir(): string | null {
  if (process.env.CORTEX_SESSION_CATALOG_TEST_MODE !== '1') return null;
  const configured = process.env.CORTEX_SESSION_CATALOG_TEST_ROOT;
  if (!configured || !path.isAbsolute(configured)) throw new Error('The session catalog test root must be absolute.');
  const leaf = fs.lstatSync(configured);
  if (!leaf.isDirectory() || leaf.isSymbolicLink()) throw new Error('The session catalog test root must be a regular directory.');
  const root = fs.realpathSync(configured);
  const temp = fs.realpathSync(os.tmpdir());
  const relative = path.relative(temp, root);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('The session catalog test root must be a dedicated child of the OS temporary directory.');
  }
  return path.join(root, 'codex', 'sessions');
}

export const CODEX_SESSIONS_DIR = isolatedSessionCatalogCodexSessionsDir()
  || path.join(os.homedir(), '.codex', 'sessions');
/**
 * The one Codex home Cortex uses: it reads sessions, config and auth here and
 * pins the app-servers it spawns to it. A CODEX_HOME inherited from the shell
 * that launched Cortex is ignored on purpose: it once made Codex write a chat
 * where Cortex could not read it back ("session page was not found").
 */
export const CODEX_HOME_DIR = path.dirname(CODEX_SESSIONS_DIR);

// Where Google's Antigravity products store local conversation trajectories.
// The agent and IDE variants share the same protobuf-ish storage format
// (read-only browse history). The `antigravity-cli` (agy) tree is what Cortex
// drives for turns — its conversations round-trip and ship a clean JSONL transcript.
export const ANTIGRAVITY_SESSIONS_DIR = path.join(os.homedir(), '.gemini', 'antigravity', 'conversations');
export const ANTIGRAVITY_IDE_SESSIONS_DIR = path.join(os.homedir(), '.gemini', 'antigravity-ide', 'conversations');
export const ANTIGRAVITY_BRAIN_DIR = path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
export const ANTIGRAVITY_IDE_BRAIN_DIR = path.join(os.homedir(), '.gemini', 'antigravity-ide', 'brain');
export const ANTIGRAVITY_CLI_DIR = path.join(os.homedir(), '.gemini', 'antigravity-cli');
export const ANTIGRAVITY_CLI_CONVERSATIONS_DIR = path.join(ANTIGRAVITY_CLI_DIR, 'conversations');
export const ANTIGRAVITY_CLI_BRAIN_DIR = path.join(ANTIGRAVITY_CLI_DIR, 'brain');
export const ANTIGRAVITY_CLI_CACHE_FILE = path.join(ANTIGRAVITY_CLI_DIR, 'cache', 'last_conversations.json');

// xAI's Grok Build CLI owns subscription auth and persisted conversations.
// Cortex honours GROK_HOME as a provider-home override, which is also useful
// for isolated tests. The vendor installer itself accepts GROK_BIN_DIR.
export const GROK_CLI_HOME = process.env.GROK_HOME || path.join(os.homedir(), '.grok');
export const GROK_CLI_SESSIONS_DIR = path.join(GROK_CLI_HOME, 'sessions');
export const GROK_CLI_CONFIG_FILE = path.join(GROK_CLI_HOME, 'config.toml');

// Moonshot AI's Kimi Code CLI stores durable sessions and config under ~/.kimi
// by default, but it also supports the documented KIMI_SHARE_DIR override.
export const KIMI_CLI_HOME = process.env.KIMI_SHARE_DIR || path.join(os.homedir(), '.kimi');
export const KIMI_CLI_SESSIONS_DIR = path.join(KIMI_CLI_HOME, 'sessions');
export const KIMI_CLI_METADATA_FILE = path.join(KIMI_CLI_HOME, 'kimi.json');
export const KIMI_CLI_CONFIG_FILE = path.join(KIMI_CLI_HOME, 'config.toml');
export const KIMI_CLI_PROBE_CWD = path.join(os.tmpdir(), 'cortex-kimi-probe');

// Native skill roots the composer's `/skill` picker discovers. Claude keeps
// plugin-provided skills under ~/.claude/plugins; Codex splits its system/user
// skills under ~/.codex/skills and plugin ("Personal") skills under the cache.
export const CLAUDE_PLUGINS_DIR = path.join(os.homedir(), '.claude', 'plugins');
// The set of plugins actually installed (source of truth). ~/.claude/plugins/
// marketplaces holds the full downloadable *catalog*, so it must not be scanned
// directly — that would surface skills that aren't available in a session.
export const CLAUDE_INSTALLED_PLUGINS_FILE = path.join(CLAUDE_PLUGINS_DIR, 'installed_plugins.json');
export const CLAUDE_SKILLS_DIR = path.join(os.homedir(), '.claude', 'skills');
export const CODEX_SKILLS_DIR = path.join(os.homedir(), '.codex', 'skills');
export const CODEX_PLUGINS_CACHE_DIR = path.join(os.homedir(), '.codex', 'plugins', 'cache');

// Resolve Claude Desktop's "Roaming\Claude" data directory on Windows.
// Claude Desktop is distributed as an MSIX/Store package, so %APPDATA%\Claude
// is a redirect reparse point into the package container. bun follows that
// redirect, but Node's fs (which the Next route handlers run under) does NOT —
// fs.existsSync returns false and reads silently come back empty. Resolve the
// real package LocalCache path directly, falling back to the plain %APPDATA%
// location for non-packaged installs.
function resolveClaudeRoamingDir(): string {
  const appdata = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const direct = path.join(appdata, 'Claude');
  if (process.platform !== 'win32') return direct;
  try {
    const pkgRoot = path.join(
      process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
      'Packages',
    );
    const pkgs = fs.readdirSync(pkgRoot).filter((d) => /^Claude_/i.test(d));
    for (const pkg of pkgs) {
      const cand = path.join(pkgRoot, pkg, 'LocalCache', 'Roaming', 'Claude');
      if (fs.existsSync(cand)) return cand;
    }
  } catch {
    /* not a packaged install — fall through */
  }
  return direct;
}

// Where Claude Desktop ("Cowork") stores local agent-mode sessions.
// macOS: ~/Library/Application Support/Claude/…
// Windows: the resolved Roaming\Claude dir (handles the MSIX redirect).
export const COWORK_DIR =
  process.platform === 'win32'
    ? path.join(resolveClaudeRoamingDir(), 'local-agent-mode-sessions')
    : path.join(os.homedir(), 'Library', 'Application Support', 'Claude', 'local-agent-mode-sessions');

// The Python helpers ship next to the server (cwd = standalone dir in the
// packaged app), so they're resolved relative to cwd.
export const DATA_DIR = process.cwd();
export const SCRIPTS_DIR = path.join(DATA_DIR, 'scripts');

// A first local-agent turn with no project chooser selection uses this
// app-managed directory. Keep the path central so the normal session route
// and a supported fresh Realtime voice draft begin in the same place.
export const DEFAULT_LOCAL_SESSION_CWD = path.join(os.homedir(), 'w3i-custom');

// Mutable shared state (the auto-reply toggle, per-contact sessions) must live
// where BOTH the UI and the WhatsApp bot agree. The bot anchors to the project
// root; in the packaged app the UI's cwd is inside the read-only .app bundle,
// so honor CORTEX_PROJECT_DIR (passed in by the Electron main process,
// and the same dir the bot runs from). Falls back to cwd for plain `next dev`.
export const STATE_DIR = process.env.CORTEX_PROJECT_DIR || process.cwd();
export const SETTINGS_FILE = path.join(STATE_DIR, 'settings.json');
export const SESSIONS_FILE = path.join(STATE_DIR, 'sessions.json');
export const SESSION_SETTINGS_FILE = path.join(STATE_DIR, 'session-settings.json');
export const PERSPECTIVES_DIR = path.join(STATE_DIR, 'perspectives');
export const BRAIN_SELECTION_HISTORY_DIR = path.join(STATE_DIR, 'brain-selection-history');
// Durable "Cortex ended this turn" markers, so a provider transcript left
// mid-turn by a Cortex Stop/failure/crash is not mistaken for an external
// client after a restart or in another Cortex process sharing this state.
export const TURN_ENDINGS_FILE = path.join(STATE_DIR, 'turn-endings.json');
export const DISPLAY_NAMES_FILE = path.join(STATE_DIR, 'display-names.json');
export const SESSION_PINS_FILE = path.join(STATE_DIR, 'session-pins.json');
export const PROJECT_PINS_FILE = path.join(STATE_DIR, 'project-pins.json');
export const PROJECT_TAGS_FILE = path.join(STATE_DIR, 'project-tags.json');
export const REFLEX_WORKSPACES_FILE = path.join(STATE_DIR, 'reflex-workspaces.json');
// Cortex and W3I list the same provider transcripts, so a fork made in one must
// nest under its parent in the other. Fork lineage therefore lives in the root
// both released products share (CORTEX_SHARED_STATE_DIR, set by electron/main.js);
// development falls back to STATE_DIR. Keep in sync with
// electron/shared-session-fork-state.js SHARED_FORK_STATE_ENTRIES.
export const SHARED_STATE_DIR = process.env.CORTEX_SHARED_STATE_DIR || STATE_DIR;
export const SESSION_FORKS_DIR = path.join(SHARED_STATE_DIR, 'session-forks');
export const SESSION_METADATA_DIR = path.join(STATE_DIR, 'session-metadata');
export const SESSION_MERGES_DIR = path.join(SHARED_STATE_DIR, 'session-merges');
// Local Business Call Concierge owns a separate restrictive state tree. It is
// deliberately not a provider transcript or renderer cache: it can contain
// redacted representation/booking evidence and must remain host-only.
export const LOCAL_CONCIERGE_DIR = path.join(STATE_DIR, 'local-concierge');
// Skool roster, enrichment, campaign, and outreach state. This remains
// separate from Postiz: Postiz owns scheduled feed publishing, while this
// directory owns the bounded group-research and first-contact workflow.
export const SKOOL_SOCIAL_DIR = path.join(STATE_DIR, 'skool-social');
// Sweet Wallet Dashboard credentials and its MCP bridge secret are shared by
// the Next dashboard/API owner and provider MCP children. This directory is
// always hardened to owner-only access by lib/sweet-wallet-dashboard/config.ts.
export const SWEET_WALLET_DASHBOARD_DIR = path.join(STATE_DIR, 'sweet-wallet-dashboard');
export const SWEET_WALLET_DASHBOARD_CONFIG_FILE = path.join(SWEET_WALLET_DASHBOARD_DIR, 'config.json');
export const SWEET_WALLET_DASHBOARD_AUTH_FILE = path.join(SWEET_WALLET_DASHBOARD_DIR, 'auth.json');
// The user's own Alchemy API key, connected from their Alchemy dashboard login
// (or pasted by hand). Written by Electron main or the dashboard route, read
// only by lib/sweet-wallet-dashboard/config.ts; never returned to a renderer.
export const SWEET_WALLET_DASHBOARD_ALCHEMY_KEY_FILE = path.join(SWEET_WALLET_DASHBOARD_DIR, 'alchemy-key.json');
export const SWEET_WALLET_DASHBOARD_MCP_TOKEN_FILE = path.join(SWEET_WALLET_DASHBOARD_DIR, 'mcp-token');
export const SWEET_WALLET_DASHBOARD_RENDERER_TOKEN_FILE = path.join(SWEET_WALLET_DASHBOARD_DIR, 'renderer-token');
export const SWEET_WALLET_DASHBOARD_AUTH_SESSION_FILE = path.join(SWEET_WALLET_DASHBOARD_DIR, 'auth-session.json');
export const SWEET_WALLET_DASHBOARD_AUTH_RESULT_FILE = path.join(SWEET_WALLET_DASHBOARD_DIR, 'auth-result.json');
export const SWEET_WALLET_DASHBOARD_DEVICE_ID_FILE = path.join(SWEET_WALLET_DASHBOARD_DIR, 'device-id');
// Inbound phone transcripts deliberately do not enter the Obsidian vault,
// campaign store, or project tree. The directory is created 0700 by the
// inbound note writer and each note is created 0600.
export const INBOUND_CALL_NOTES_DIR = path.join(STATE_DIR, 'inbound-calls');
// Rendered MCP-UI resources (`ui://…` HTML a tool returned) are cached here
// and served read-only to a sandboxed iframe. Regenerable: every entry can be
// rebuilt by re-reading the transcript, so it is a cache, not state.
export const MCP_UI_CACHE_DIR = path.join(STATE_DIR, '.mcp-ui');
export const VISUALIZE_CACHE_DIR = path.join(STATE_DIR, '.visualize');
export const LOCAL_LLM_DIR = path.join(STATE_DIR, '.local-llm');
export const LOCAL_CODEX_HOME = path.join(LOCAL_LLM_DIR, 'codex-home');
export const LOCAL_CODEX_SESSIONS_DIR = path.join(LOCAL_CODEX_HOME, 'sessions');
// Meta Model API uses Codex app-server as an isolated harness. Keeping this
// state separate from ~/.codex prevents model sessions, skills, MCP config,
// and plugin cache from crossing provider boundaries.
export const META_MODEL_API_DIR = path.join(STATE_DIR, '.meta-model-api');
export const META_MODEL_API_CONFIG_FILE = path.join(META_MODEL_API_DIR, 'config.json');
export const META_MODEL_API_MODE_FILE = path.join(META_MODEL_API_DIR, 'access-mode.json');
export const META_CODEX_HOME = path.join(META_MODEL_API_DIR, 'codex-home');
export const META_CODEX_SESSIONS_DIR = path.join(META_CODEX_HOME, 'sessions');
export const META_CODEX_SKILLS_DIR = path.join(META_CODEX_HOME, 'skills');
export const META_CODEX_PLUGINS_CACHE_DIR = path.join(META_CODEX_HOME, 'plugins', 'cache');
export const BOT_STATE_FILE = path.join(STATE_DIR, '.bot-state.json');
export const BOT_QR_FILE = path.join(STATE_DIR, '.bot-qr.txt');
// Captured stdout/stderr of the running WhatsApp bot, so the UI can surface
// its logs. Reset on each start; read tail-first by the bot-manager.
export const BOT_LOG_FILE = path.join(STATE_DIR, '.bot-log.txt');
// Structured JSONL events and the editable accountant configuration shared by
// the WhatsApp bot and the Cortex settings UI.
export const BOT_EVENT_LOG_FILE = path.join(STATE_DIR, 'bot.log');
// Records the detached sidecar this app started, so the next app start can find
// and stop one that outlived it. See lib/sidecar-process.ts.
export const BOT_PID_FILE = path.join(STATE_DIR, '.bot.pid');

// ── Telegram auto-reply sidecar ────────────────────────────────────────────
// A second, fully independent messenger sidecar: its own auth, lifecycle, and
// state files, so starting or re-linking one messenger never disturbs the
// other. It mirrors the WhatsApp file set above rather than sharing it.
export const TELEGRAM_BOT_STATE_FILE = path.join(STATE_DIR, '.telegram-bot-state.json');
// The `tg://login?token=…` URL the sidecar is currently offering, rendered as a
// QR image by /api/telegram-bot/qr. Removed as soon as the login completes.
export const TELEGRAM_BOT_QR_FILE = path.join(STATE_DIR, '.telegram-bot-qr.txt');
export const TELEGRAM_BOT_LOG_FILE = path.join(STATE_DIR, '.telegram-bot-log.txt');
export const TELEGRAM_BOT_EVENT_LOG_FILE = path.join(STATE_DIR, 'telegram-bot.log');
export const TELEGRAM_BOT_PID_FILE = path.join(STATE_DIR, '.telegram-bot.pid');
/** Claude Remote Control sidecar (`claude remote-control`): user config and pid record. */
export const CLAUDE_REMOTE_CONTROL_CONFIG_FILE = path.join(STATE_DIR, 'claude-remote-control.json');
export const CLAUDE_REMOTE_CONTROL_PID_FILE = path.join(STATE_DIR, '.claude-remote-control.pid');
// SECRET. A teleproto StringSession is not a scoped token: it can read every
// message and send as the linked account. Written 0600 by the sidecar, never
// logged, never bundled into a release or a support archive, and deleted when
// the user unlinks. See lib/telegram-config.ts for the api_id/api_hash pair.
export const TELEGRAM_SESSION_FILE = path.join(STATE_DIR, '.telegram-session');
// SECRET. The user's own my.telegram.org application credentials.
export const TELEGRAM_CREDENTIALS_FILE = path.join(STATE_DIR, '.telegram-credentials.json');
// Dedicated CLI run directory, so Telegram transcripts form their own project
// group instead of mixing with WhatsApp's or the interactive sessions.
export const TELEGRAM_AUTOREPLY_DIR = path.join(STATE_DIR, 'telegram-autoreply');
export const ACCOUNTANT_CONFIG_FILE = path.join(
  STATE_DIR,
  'whatsapp-autoreply',
  'config',
  'companies.csv',
);
export const ACCOUNTANT_SKILL_FILE = path.join(
  STATE_DIR,
  'bot',
  'accountant',
  'skills',
  'whatsapp-accountant',
  'SKILL.md',
);
export const ACCOUNTANT_GOOGLE_SHEETS_FILE = path.join(
  STATE_DIR,
  'whatsapp-autoreply',
  'config',
  'google-sheets.json',
);
// The Google Drive receipt sync keeps only Drive folder/file IDs and upload
// timestamps here. OAuth remains owned by the connected Google Drive plugin.
export const ACCOUNTANT_GOOGLE_DRIVE_FILE = path.join(
  STATE_DIR,
  'whatsapp-autoreply',
  'config',
  'google-drive.json',
);
export const ACCOUNTANT_GOOGLE_REPORTS_FILE = path.join(
  STATE_DIR,
  'whatsapp-autoreply',
  'config',
  'google-reports.json',
);

// The App Store's OpenMontage add-on (lib/openmontage-installer.ts) clones its
// checkout here — under the app's existing hidden data dir rather than loose in
// the home directory — so W3I's product data root stays the one place W3I-owned
// tool checkouts live.
export const OPENMONTAGE_DIR = path.join(CORTEX_DATA_DIR, 'openmontage');

// Legacy locations of the standalone Cortex Builder .app, kept only so
// lib/builder/migrate.ts can remove what an older Cortex installed: the managed
// build workspace, the bundle itself, and the Electron userData directory where
// that app kept its own jobs, clones and GitHub token. Both userData spellings
// are listed because the directory is named after the app bundle
// (`Cortex Builder`), while an unpackaged run of the same source fell back to
// its package name. Nothing writes to these any more.
export const LEGACY_BUILDER_APP_ROOT = process.env.CORTEX_BUILDER_APP_ROOT
  || path.join(CORTEX_DATA_DIR, 'apps', 'cortex-builder');
export const LEGACY_BUILDER_APPLICATION = process.env.CORTEX_BUILDER_APPLICATION
  || path.join(os.homedir(), 'Applications', 'W3I Builder.app');
export const LEGACY_BUILDER_STATE_DIRS = [
  path.join(os.homedir(), 'Library', 'Application Support', 'W3I Builder'),
  path.join(os.homedir(), 'Library', 'Application Support', 'w3i-builder'),
];

// Cortex Builder runs inside Cortex as an add-on (lib/builder/*). Everything it
// remembers between runs lives here: the GitHub token, the selected repository,
// release jobs and their logs, and the cloned build workspaces. Written
// owner-only (dirs 0700, files 0600) because auth.json holds a GitHub token.
export const BUILDER_DIR = process.env.CORTEX_BUILDER_STATE_DIR
  || path.join(CORTEX_DATA_DIR, 'builder');
export const BUILDER_AUTH_FILE = path.join(BUILDER_DIR, 'auth.json');
export const BUILDER_CONFIG_FILE = path.join(BUILDER_DIR, 'config.json');
export const BUILDER_STATE_FILE = path.join(BUILDER_DIR, 'state.json');
export const BUILDER_JOBS_DIR = path.join(BUILDER_DIR, 'jobs');
export const BUILDER_REPOSITORIES_DIR = path.join(BUILDER_DIR, 'repositories');
export const BUILDER_ASKPASS_FILE = path.join(BUILDER_DIR, 'git-askpass.sh');
// Shared secret handed only to the cortex_builder MCP child process so its
// loopback calls into /api/builder can be told apart from a browser's.
export const BUILDER_MCP_TOKEN_FILE = path.join(BUILDER_DIR, 'mcp-token');
// One-shot marker recording that the pre-add-on standalone .app was removed.
export const BUILDER_MIGRATION_FILE = path.join(BUILDER_DIR, 'migrated.json');

// The release driver and its companion scripts are Cortex's own, NOT the build
// workspace's: the workspace is a clone of whatever repository the user picked,
// and it must not get to choose the script that receives the GitHub token and
// decides where the release is published. `electron/copy-assets.mjs` copies
// these repo-root files next to the standalone server; in development they are
// read straight from the repository root (cwd).
export const BUILDER_RELEASE_ASSETS_DIRS = [
  path.join(DATA_DIR, 'cortex-builder-assets'),
  DATA_DIR,
];

// The App Store's Postiz add-on (lib/postiz-installer.ts) self-hosts a local
// Docker Compose stack (postiz + postgres + redis) here. The compose file and
// its env live under the managed data dir; the config file holds the Public API
// key used to reach the local Postiz MCP endpoint and is written owner-only.
export const POSTIZ_DIR = process.env.CORTEX_POSTIZ_DIR
  || path.join(CORTEX_DATA_DIR, 'postiz');
export const POSTIZ_DATA_DIR = path.join(POSTIZ_DIR, 'data');
export const POSTIZ_COMPOSE_FILE = path.join(POSTIZ_DIR, 'docker-compose.yml');
export const POSTIZ_ENV_FILE = path.join(POSTIZ_DIR, 'postiz.env');
// User-owned overrides (social provider credentials, SMTP, etc.). The installer
// creates this once with a commented template and NEVER overwrites it, so
// custom env survives Repair/reinstall (unlike the managed postiz.env).
export const POSTIZ_LOCAL_ENV_FILE = path.join(POSTIZ_DIR, 'postiz.local.env');
export const POSTIZ_CONFIG_FILE = path.join(POSTIZ_DATA_DIR, 'config.json');

// The App Store's OpenBot app (lib/openbot-installer.ts) runs two services
// borrowed from CopilotKit/openbot — `agent-computer` and `supervisor` — as a
// local Docker Compose stack. Nothing else of OpenBot is used: its `server`
// hard-requires CopilotKit Intelligence (a hosted service), and Cortex already
// owns threads and memory, so only the container-per-bot machinery is taken.
//
// Upstream publishes no images, so the installer clones the repo at a pinned
// commit into OPENBOT_REPO_DIR and builds from it. Everything Cortex generates
// (compose file, env, config) lives beside that checkout, never inside it, so a
// re-clone never destroys configuration and the checkout stays byte-identical
// to the pinned commit.
export const OPENBOT_DIR = process.env.CORTEX_OPENBOT_DIR
  || path.join(CORTEX_DATA_DIR, 'openbot');
export const OPENBOT_REPO_DIR = path.join(OPENBOT_DIR, 'repo');
export const OPENBOT_DATA_DIR = path.join(OPENBOT_DIR, 'data');
export const OPENBOT_COMPOSE_FILE = path.join(OPENBOT_DIR, 'docker-compose.yml');
export const OPENBOT_ENV_FILE = path.join(OPENBOT_DIR, 'openbot.env');
// Cortex's own tenant package for the OpenBot app, copied from
// scripts/openbot/tenant at install and bind-mounted into the container. A
// sibling of repo/ rather than inside it: the clone is replaced wholesale when
// the pin moves, and this must survive that.
export const OPENBOT_TENANT_DIR = path.join(OPENBOT_DIR, 'tenant');
export const OPENBOT_CONFIG_FILE = path.join(OPENBOT_DATA_DIR, 'config.json');
// Gateway decisions, takeover events and secret requests. One JSONL file rather
// than a database: the dashboard tails it, and an audit trail that can be read
// with `tail` survives Cortex not running.
export const OPENBOT_AUDIT_FILE = path.join(OPENBOT_DATA_DIR, 'audit.jsonl');

// Where a Cortex CLI session rooted by "Ask about this bot" lives — one
// directory per bot. A SIBLING of OPENBOT_DIR, deliberately not nested inside
// it: OPENBOT_DIR already holds `repo/` and `data/`, and a bot literally named
// "repo" or "data" would collide with the installer's own state if bot
// folders lived alongside them.
//
// This is Cortex Builder's own trick (a session rooted under ~/CortexDev gets
// Builder's system prompt and a sidebar badge automatically, just from its
// cwd) applied here: a session whose cwd is under this directory is
// recognisably an OpenBot session — in Finder, in the sidebar, and to the
// model, which reads a hint keyed off this same path. See
// lib/openbot-workspace.ts.
export const OPENBOT_SESSIONS_DIR = process.env.CORTEX_OPENBOT_SESSIONS_DIR
  || path.join(CORTEX_DATA_DIR, 'openbot-sessions');

// Dopamine Mobile link (W3I): the pairing file holds the user's community-signal api key, so it is a
// secret. Owner-only (0600) and removed on unpair.
export const DOPAMINE_MOBILE_LINK_FILE = path.join(CORTEX_DATA_DIR, 'integrations', 'dopamine-mobile', 'pairing.json');

// Comp AI CRM is a replaceable pinned upstream checkout with Cortex-owned
// configuration, overlay evidence, runtime logs, and install receipt. Customer
// records remain in the separately owned native Postgres data directory.
export const COMP_CRM_ROOT = path.join(CORTEX_DATA_DIR, 'apps', 'comp-crm');
export const COMP_CRM_SOURCE_DIR = path.join(COMP_CRM_ROOT, 'source');
export const COMP_CRM_CONFIG_FILE = path.join(COMP_CRM_ROOT, 'config.json');
export const COMP_CRM_CONFIG_BACKUP_FILE = path.join(COMP_CRM_ROOT, 'config.backup.json');
export const COMP_CRM_ENV_FILE = path.join(COMP_CRM_ROOT, 'crm.env');
export const COMP_CRM_INSTALL_RECEIPT_FILE = path.join(COMP_CRM_ROOT, 'install-receipt.json');
export const COMP_CRM_RUNTIME_DIR = path.join(COMP_CRM_ROOT, 'runtime');
export const COMP_CRM_LOG_FILE = path.join(COMP_CRM_RUNTIME_DIR, 'runtime.log');
export const COMP_CRM_PID_FILE = path.join(COMP_CRM_RUNTIME_DIR, 'pids.json');
export const COMP_CRM_POSTGRES_RUNTIME_DIR = path.join(COMP_CRM_ROOT, 'postgres-runtime');
export const COMP_CRM_POSTGRES_DATA_DIR = path.join(COMP_CRM_ROOT, 'postgres-data');
export const COMP_CRM_POSTGRES_ASSET_DIR = path.join(SCRIPTS_DIR, 'comp-crm', 'postgres');
export const COMP_CRM_POSTGRES_SERVER = path.join(COMP_CRM_POSTGRES_ASSET_DIR, 'server.mjs');
export const COMP_CRM_OVERLAY_DIR = path.join(SCRIPTS_DIR, 'comp-crm', 'overlay');
export const COMP_CRM_OVERLAY_MANIFEST = path.join(SCRIPTS_DIR, 'comp-crm', 'overlay-manifest.json');

// Managed App Store installation and configuration for the Dopamine Trading
// add-on. The managed runtime copy is replaceable; public configuration and
// install state survive upgrades. The execution environment file may contain
// an API-wallet signing key and is therefore always written owner-only.
export const DOPAMINE_ADDON_ROOT = process.env.CORTEX_DOPAMINE_ADDON_ROOT
  || path.join(CORTEX_DATA_DIR, 'addons', 'dopamine-hyperliquid');
export const DOPAMINE_CURRENT_DIR = path.join(DOPAMINE_ADDON_ROOT, 'current');
export const DOPAMINE_DATA_DIR = path.join(DOPAMINE_ADDON_ROOT, 'data');
export const DOPAMINE_CONFIG_FILE = path.join(DOPAMINE_DATA_DIR, 'config.json');
export const DOPAMINE_EXECUTION_ENV_FILE = path.join(DOPAMINE_DATA_DIR, 'execution.env');
export const DOPAMINE_SERVICE_CONFIG_FILE = path.join(DOPAMINE_DATA_DIR, 'service.json');
export const DOPAMINE_RULES_FILE = path.join(DOPAMINE_DATA_DIR, 'rules.json');
export const DOPAMINE_INSTALL_STATE_FILE = path.join(DOPAMINE_ADDON_ROOT, 'install-state.json');

// cua-driver (Hermes background computer use) is a capability dependency of the
// existing computer_control feature, not an App Store product — no subscription
// gate, no installedProducts entry. Installed-ness is derived from disk (receipt +
// active.json pin), never from a settings flag. See docs/DATA_AND_STATE.md.

// Chrome DevTools MCP is a locked App Store add-on. Source metadata and the
// Cortex privacy wrapper ship here. This directory is immutable in a packaged
// app; npm dependencies are installed below the managed runtime root instead.
export const CHROME_DEVTOOLS_MCP_BUNDLED_SOURCE_DIR = path.join(DATA_DIR, 'addons', 'chrome-devtools-mcp');
export const CHROME_DEVTOOLS_MCP_ROOT = process.env.CORTEX_CHROME_DEVTOOLS_MCP_ROOT
  || path.join(CORTEX_DATA_DIR, 'apps', 'chrome-devtools-mcp');
export const CHROME_DEVTOOLS_MCP_VERSIONS_DIR = path.join(CHROME_DEVTOOLS_MCP_ROOT, 'versions');
export const CHROME_DEVTOOLS_MCP_STAGING_DIR = path.join(CHROME_DEVTOOLS_MCP_ROOT, 'staging');
export const CHROME_DEVTOOLS_MCP_ACTIVE_FILE = path.join(CHROME_DEVTOOLS_MCP_ROOT, 'active.json');

export const CUA_DRIVER_BUNDLED_SOURCE_DIR = path.join(DATA_DIR, 'addons', 'cua-driver');
export const CUA_DRIVER_ROOT = process.env.CORTEX_CUA_DRIVER_ROOT
  || path.join(CORTEX_DATA_DIR, 'apps', 'cua-driver');
export const CUA_DRIVER_ACTIVE_FILE = path.join(CUA_DRIVER_ROOT, 'active.json');
export const CUA_DRIVER_OPERATION_FILE = path.join(CUA_DRIVER_ROOT, 'operation.json');
export const CUA_DRIVER_INSTALLS_DIR = path.join(CUA_DRIVER_ROOT, 'installs');
export const CUA_DRIVER_RECEIPTS_DIR = path.join(CUA_DRIVER_ROOT, 'receipts');
export const CUA_DRIVER_INSTALL_AUTH_DIR = path.join(CORTEX_DATA_DIR, 'security', 'cua-driver');
export const CUA_DRIVER_INSTALL_RECEIPT_KEY_FILE = path.join(CUA_DRIVER_INSTALL_AUTH_DIR, 'cua-driver-install-receipts.key');
export const CUA_DRIVER_STAGING_DIR = path.join(CUA_DRIVER_ROOT, 'staging');
export const CUA_DRIVER_DOWNLOADS_DIR = path.join(CUA_DRIVER_ROOT, 'downloads');
export const CUA_DRIVER_LOGS_DIR = path.join(CUA_DRIVER_ROOT, 'logs');

// The App Store's Crucix add-on (lib/crucix-installer.ts) clones an UNMODIFIED
// upstream checkout (AGPL-3.0) here and talks to it only over its own HTTP/SSE
// interface — never by patching its source. The only file W3I writes inside
// the checkout is `.env`, which upstream gitignores, so the working tree stays
// clean and the arm's-length boundary is verifiable (`git status --porcelain`).
//
// !! This path must contain NO dot-prefixed component. !!
//
// Unlike every other W3I-managed checkout it does NOT live under
// ~/.cortex-ai-sessions-w3i. Crucix serves its own dashboard, and upstream's
// pre-first-sweep branch calls `res.sendFile(<absolute path>)` with no `root`
// option (server.mjs:242). Express hands that to `send`, whose default
// `dotfiles: 'ignore'` rejects any path containing a dot-prefixed segment — so
// under ~/.cortex-ai-sessions-w3i EVERY file it serves 404s, and the dashboard shows
// a raw NotFoundError stack until the first sweep finishes. Passing `root` would
// fix it, but that is upstream's code and we do not patch the checkout.
//
// scripts/verify-crucix-appstore.ts asserts this stays dot-free.
function crucixAppDataRoot(): string {
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'W3I');
  }
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'W3I');
  }
  // XDG's data dirs (~/.local/share, ~/.config) are all dot-prefixed, so Linux
  // gets a plain visible directory rather than a silently broken dashboard.
  return path.join(os.homedir(), 'w3i-data');
}

export const CRUCIX_DIR = process.env.CORTEX_CRUCIX_DIR
  || path.join(crucixAppDataRoot(), 'crucix');

/** Pre-fix install location, migrated away from on next install/start. */
export const CRUCIX_LEGACY_DIR = path.join(os.homedir(), '.cortex-ai-sessions-w3i', 'crucix');
export const CRUCIX_REPO_DIR = path.join(CRUCIX_DIR, 'repo');
export const CRUCIX_ENV_FILE = path.join(CRUCIX_REPO_DIR, '.env');
// Supervisor bookkeeping: pid files, the enabled-file sentinel, and status.
export const CRUCIX_RUN_DIR = path.join(CRUCIX_DIR, 'run');
export const CRUCIX_ENABLED_FILE = path.join(CRUCIX_RUN_DIR, 'enabled');
export const CRUCIX_INSTALL_STATE_FILE = path.join(CRUCIX_DIR, 'install-state.json');
// Per-subscription user-authored skills. Each holds a SKILL.md and an
// owner-only .env; only SKILL.md is ever copied into the CLI's skills tree.
export const CRUCIX_SKILLS_DIR = path.join(CRUCIX_DIR, 'skills');
// Working directory for each subscription's auto-created conversation. Kept out
// of any real project: these turns run unattended and, by default, with full
// permissions — pointing them at the user's repo would let a feed-triggered
// agent edit code nobody asked it to touch.
export const CRUCIX_WORKSPACES_DIR = path.join(CRUCIX_DIR, 'workspaces');

// Crucix event plumbing is Cortex state, not part of the upstream checkout, so
// it lives beside native-automations.json where the Electron main process and
// the Next server both agree on the path.
export const CRUCIX_SUBSCRIPTIONS_FILE = path.join(STATE_DIR, 'crucix-subscriptions.json');
export const CRUCIX_DISPATCH_STATE_FILE = path.join(STATE_DIR, 'crucix-dispatch-state.json');

// Working directory the /goal completion-condition evaluator runs its throwaway
// CLI turns in. Kept away from any real project cwd so no project CLAUDE.md /
// AGENTS.md can bias the verdict — and so its rollouts/sessions can be filtered
// out of the project list (they are internal plumbing, not user work).
export const GOAL_EVAL_DIR = path.join(STATE_DIR, '.goal-eval');

/**
 * Recognize goal-evaluator working directories from the current or an older
 * Cortex state root. Development and packaged runs can use different
 * STATE_DIR values, but every evaluator cwd reserves the `.goal-eval` basename.
 */
export function isGoalEvalDir(candidate: string): boolean {
  return path.basename(path.resolve(candidate)) === path.basename(GOAL_EVAL_DIR);
}

// The Obsidian vault the Knowledge Graph reads from and writes to. This vault
// is the *source of truth* for the graph: rebuilds write markdown notes here and
// every search re-parses them, so notes edited in Obsidian are authoritative.
// The repo ships an empty scaffold vault at <root>/obsidian; the graph lives in
// its own top-level area so it never collides with session/attachment exports.
export const OBSIDIAN_VAULT_DIR = path.join(STATE_DIR, 'obsidian');
export const KNOWLEDGE_GRAPH_DIR = path.join(OBSIDIAN_VAULT_DIR, 'Knowledge Graph');

// Standalone Obsidian vaults for the per-conversation "Build graph" button —
// one self-contained vault per conversation, kept separate from the shared
// Knowledge Graph vault above so a single conversation's entities never merge
// into (or get diluted by) the global graph.
export const CONVERSATION_VAULTS_DIR = path.join(STATE_DIR, 'conversation-graphs');

// Long-term memory (lib/memory). Deliberately *not* inside the Obsidian vault:
// the graph's markdown notes are human-authored artifacts, whereas memory
// records carry scores that are rewritten on every recall, so they live as
// plain JSON — one file per scope — that can be rewritten cheaply.
export const MEMORY_DIR = path.join(STATE_DIR, 'memory');
export const MEMORY_GLOBAL_FILE = path.join(MEMORY_DIR, 'global.json');
export const MEMORY_PROJECTS_DIR = path.join(MEMORY_DIR, 'projects');
export const MEMORY_CONFLICT_LOG_FILE = path.join(MEMORY_DIR, 'conflicts.log.jsonl');

// Where composer attachments ("Add files or photos") are persisted. Lives under
// the shared state dir so the path is stable and readable by the local CLI.
export const UPLOADS_DIR = path.join(STATE_DIR, '.uploads');
export const COMPUTER_CONTROL_LOG_DIR = path.join(STATE_DIR, 'logs');
export const COMPUTER_CONTROL_STOP_FILE = path.join(STATE_DIR, 'computer-control.stop');
// Saved action recordings (computer-control record & replay) plus the live
// recorder's state/sentinel files. Shared state so every session sees them.
export const COMPUTER_CONTROL_RECORDINGS_DIR = path.join(STATE_DIR, 'recordings');

// Resolve a CLI (`claude`/`codex`) on macOS/Linux the app drives for turns.
//
// The app is launched from the macOS GUI (Finder/Dock), where PATH is launchd's
// minimal default (/usr/bin:/bin:/usr/sbin:/sbin) — NOT the login-shell PATH.
// So `which claude` misses an npm-global or Homebrew install that works fine in
// Terminal, and the caller falls through to ~/.local/bin/<name>; if the binary
// actually lives elsewhere, spawning that path dies with ENOENT at sign-in.
// Probe the common install dirs the GUI PATH omits (mirrors findAgyBin) before
// giving up. Returns null so each caller keeps its own last-resort default.
function resolveUnixCliBin(name: string): string | null {
  const home = os.homedir();
  // Direct file probes first — deterministic and independent of the inherited
  // PATH, so they work identically whether launched from a terminal or the GUI.
  const candidates = [
    path.join(home, '.local', 'bin', name),
    path.join(home, '.bun', 'bin', name),
    `/opt/homebrew/bin/${name}`,
    `/usr/local/bin/${name}`,
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  // Then honour anything already on PATH (covers nvm/pyenv/custom prefixes when
  // the app happens to inherit a fuller PATH, e.g. launched from a terminal).
  try {
    const found = execSync(`which ${name} 2>/dev/null`, { encoding: 'utf8' }).trim();
    if (found) return found;
  } catch { /* not on the current PATH */ }
  return null;
}

/** GitHub CLI used by Cortex Builder for the user's own GitHub sign-in.
 *  `GH_BIN` lets tests and unusual installs point at a specific binary. */
export function findGhBin(): string {
  if (process.env.GH_BIN) return process.env.GH_BIN;
  if (process.platform === 'win32') return 'gh';
  return resolveUnixCliBin('gh') || 'gh';
}

export function findClaudeBin(): string {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  if (process.platform === 'win32') {
    try {
      const found = execSync('where claude', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
        .split(/\r?\n/)[0].trim();
      if (found) return found;
    } catch { /* not on PATH */ }
    // npm global install lands claude.cmd in %APPDATA%\npm
    const npmGlobal = path.join(process.env.APPDATA || '', 'npm', 'claude.cmd');
    if (fs.existsSync(npmGlobal)) return npmGlobal;
    // The official Windows installer may not refresh Electron's inherited PATH.
    // Probe its documented per-user launchers directly before falling back to a
    // bare command, so a just-completed installer rerun is immediately usable.
    const localHomeLauncher = path.join(os.homedir(), '.local', 'bin', 'claude.exe');
    if (fs.existsSync(localHomeLauncher)) return localHomeLauncher;
    const officialLauncher = path.join(
      process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
      'Programs', 'Claude', 'bin', 'claude.exe',
    );
    if (fs.existsSync(officialLauncher)) return officialLauncher;
    return 'claude';
  }
  return resolveUnixCliBin('claude') ?? `${os.homedir()}/.local/bin/claude`;
}

export function findCodexBin(): string {
  if (process.env.CODEX_BIN) return process.env.CODEX_BIN;
  if (process.platform === 'win32') {
    try {
      const found = execSync('where codex', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
        .split(/\r?\n/)[0].trim();
      if (found) return found;
    } catch { /* not on PATH */ }
    const npmGlobal = path.join(process.env.APPDATA || '', 'npm', 'codex.cmd');
    if (fs.existsSync(npmGlobal)) return npmGlobal;
    // The official standalone Windows installer places the stable command here.
    // Check it before the Codex Desktop bundle fallback below so an installer
    // rerun and the in-app updater resolve the same executable.
    const officialStandalone = path.join(
      process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
      'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe',
    );
    if (fs.existsSync(officialStandalone)) return officialStandalone;
    // Codex Desktop bundles the CLI under %LOCALAPPDATA%\OpenAI\Codex\bin\<hash>\
    // codex.exe; the hash dir is version-specific, so pick the newest that has it.
    const codexBinRoot = path.join(
      process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
      'OpenAI', 'Codex', 'bin',
    );
    try {
      const dirs = fs.readdirSync(codexBinRoot)
        .map((d) => path.join(codexBinRoot, d))
        .filter((d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } })
        .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
      for (const d of dirs) {
        const exe = path.join(d, 'codex.exe');
        if (fs.existsSync(exe)) return exe;
      }
    } catch { /* Codex Desktop not installed */ }
    return 'codex';
  }
  return resolveUnixCliBin('codex') ?? `${os.homedir()}/.local/bin/codex`;
}

// Locate the Antigravity CLI (`agy`), the headless agent binary Cortex drives for
// turns — like `claude`/`codex`. Installed to ~/.local/bin by the official script,
// or via Homebrew.
export function findAgyBin(): string {
  if (process.env.AGY_BIN) return process.env.AGY_BIN;
  if (process.platform === 'win32') {
    try {
      const found = execSync('where agy', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
        .split(/\r?\n/)[0].trim();
      if (found) return found;
    } catch { /* not on PATH */ }
    const canonical = path.join(
      process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
      'agy', 'bin', 'agy.exe',
    );
    if (fs.existsSync(canonical)) return canonical;
    return 'agy.exe';
  }
  const localBin = path.join(os.homedir(), '.local', 'bin', 'agy');
  if (fs.existsSync(localBin)) return localBin;
  try {
    const found = execSync('which agy 2>/dev/null', { encoding: 'utf8' }).trim();
    if (found) return found;
  } catch { /* not on PATH */ }
  // Homebrew cask default + last-resort bare name.
  const brewBin = '/opt/homebrew/bin/agy';
  if (fs.existsSync(brewBin)) return brewBin;
  return 'agy';
}

// Locate xAI's official Grok Build CLI. The shell and npm installers both keep
// the canonical binary under ~/.grok/bin, while package managers may put it on
// PATH instead.
export function findGrokBin(): string {
  if (process.env.GROK_BIN) return process.env.GROK_BIN;
  if (process.platform === 'win32') {
    try {
      const found = execSync('where grok', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
        .split(/\r?\n/)[0].trim();
      if (found) return found;
    } catch { /* not on PATH */ }
    const canonical = path.join(GROK_CLI_HOME, 'bin', 'grok.exe');
    if (fs.existsSync(canonical)) return canonical;
    const npmGlobal = path.join(process.env.APPDATA || '', 'npm', 'grok.cmd');
    if (fs.existsSync(npmGlobal)) return npmGlobal;
    return 'grok.exe';
  }
  const canonical = path.join(GROK_CLI_HOME, 'bin', 'grok');
  if (fs.existsSync(canonical)) return canonical;
  const localBin = path.join(os.homedir(), '.local', 'bin', 'grok');
  if (fs.existsSync(localBin)) return localBin;
  try {
    const found = execSync('which grok 2>/dev/null', { encoding: 'utf8' }).trim();
    if (found) return found;
  } catch { /* not on PATH */ }
  const brewBin = '/opt/homebrew/bin/grok';
  if (fs.existsSync(brewBin)) return brewBin;
  return 'grok';
}

// Gemini CLI is used only for user-created MCP registration.
export function findGeminiBin(): string {
  if (process.env.GEMINI_BIN) return process.env.GEMINI_BIN;
  if (process.platform === 'win32') {
    try {
      const found = execSync('where gemini', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
        .split(/\r?\n/)[0].trim();
      if (found) return found;
    } catch { /* not on PATH */ }
    const npmGlobal = path.join(process.env.APPDATA || '', 'npm', 'gemini.cmd');
    if (fs.existsSync(npmGlobal)) return npmGlobal;
    return 'gemini';
  }
  return resolveUnixCliBin('gemini') ?? 'gemini';
}

export function findKimiBin(): string {
  if (process.env.KIMI_BIN) return process.env.KIMI_BIN;
  const exe = process.platform === 'win32' ? 'kimi.exe' : 'kimi';
  if (process.platform === 'win32') {
    try {
      const found = execSync('where kimi', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
        .split(/\r?\n/)[0].trim();
      if (found) return found;
    } catch { /* not on PATH */ }
    const canonical = path.join(KIMI_CLI_HOME, 'bin', exe);
    if (fs.existsSync(canonical)) return canonical;
    const uvShim = path.join(
      process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
      'Programs', 'Python', 'Scripts', exe,
    );
    if (fs.existsSync(uvShim)) return uvShim;
    return exe;
  }
  const uvShim = path.join(os.homedir(), '.local', 'bin', exe);
  if (fs.existsSync(uvShim)) return uvShim;
  const canonical = path.join(KIMI_CLI_HOME, 'bin', exe);
  if (fs.existsSync(canonical)) return canonical;
  try {
    const found = execSync('which kimi 2>/dev/null', { encoding: 'utf8' }).trim();
    if (found) return found;
  } catch { /* not on PATH */ }
  return exe;
}

export function findExistingUvBin(): string | null {
  if (process.env.UV_BIN) {
    const configured = process.env.UV_BIN.trim();
    if (!configured) return null;
    if (isExecutable(configured)) return configured;
    if (!configured.includes('/') && !configured.includes('\\')) {
      try {
        const lookup = process.platform === 'win32' ? 'where.exe' : '/usr/bin/which';
        const found = execFileSync(lookup, [configured], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        }).split(/\r?\n/)[0].trim();
        if (found && isExecutable(found)) return found;
      } catch { /* configured uv is not available */ }
    }
    return null;
  }
  const exe = process.platform === 'win32' ? 'uv.exe' : 'uv';
  if (process.platform === 'win32') {
    try {
      const found = execSync('where uv', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
        .split(/\r?\n/)[0].trim();
      if (found && isExecutable(found)) return found;
    } catch { /* not on PATH */ }
    const candidates = [
      path.join(
        process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
        'Programs',
        'Python',
        'Scripts',
        exe,
      ),
      path.join(os.homedir(), '.cargo', 'bin', exe),
      path.join(os.homedir(), '.local', 'bin', exe),
    ];
    for (const candidate of candidates) {
      if (isExecutable(candidate)) return candidate;
    }
    return null;
  }
  const cargoBin = path.join(os.homedir(), '.cargo', 'bin', exe);
  if (isExecutable(cargoBin)) return cargoBin;
  const resolved = resolveUnixCliBin('uv');
  return resolved && isExecutable(resolved) ? resolved : null;
}

let nodeBinCache: string | null = null;

export function findNodeBin(): string {
  if (nodeBinCache) return nodeBinCache;
  if (process.env.NODE_BIN && isExecutable(process.env.NODE_BIN)) {
    nodeBinCache = process.env.NODE_BIN;
    return nodeBinCache;
  }
  if (process.env.CORTEX_NODE_BIN && isExecutable(process.env.CORTEX_NODE_BIN)) {
    nodeBinCache = process.env.CORTEX_NODE_BIN;
    return nodeBinCache;
  }

  if (process.platform === 'win32') {
    try {
      const found = execSync('where node', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
        .split(/\r?\n/)[0].trim();
      if (found && isExecutable(found)) { nodeBinCache = found; return found; }
    } catch { /* not found */ }
    nodeBinCache = 'node';
    return nodeBinCache;
  }

  const shell = process.env.SHELL || '/bin/zsh';
  const fromShell = (cmd: string): string | null => {
    try {
      const raw = execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      const m = raw.match(/<<NODEBIN:(.*?):NODEBIN>>/s);
      const found = m?.[1]?.trim();
      return found && isExecutable(found) ? found : null;
    } catch {
      return null;
    }
  };

  const viaLoginShell = fromShell(
    `${JSON.stringify(shell)} -ilc 'printf "<<NODEBIN:%s:NODEBIN>>" "$(command -v node)"'`,
  );
  if (viaLoginShell) { nodeBinCache = viaLoginShell; return viaLoginShell; }

  const viaProcessPath = fromShell(
    `/bin/sh -c 'printf "<<NODEBIN:%s:NODEBIN>>" "$(command -v node)"'`,
  );
  if (viaProcessPath) { nodeBinCache = viaProcessPath; return viaProcessPath; }

  if (isExecutable(process.execPath) && /(?:^|\/)node(?:js)?$/.test(process.execPath)) {
    nodeBinCache = process.execPath;
    return nodeBinCache;
  }

  nodeBinCache = 'node';
  return nodeBinCache;
}

function isExecutable(candidate: string): boolean {
  try {
    fs.accessSync(candidate, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

// Resolve a python3 the spawned helper scripts (claude_*.py, codex_*.py) can run.
// Shared by every Python bridge so they agree on the interpreter.
let pythonBinCache: string | null = null;

export function findPythonBin(): string {
  if (pythonBinCache) return pythonBinCache;
  if (process.env.PYTHON_BIN) {
    pythonBinCache = process.env.PYTHON_BIN;
    return pythonBinCache;
  }

  if (process.platform === 'win32') {
    // Prefer the Python Launcher for Windows ('py -3') so we pick the right
    // interpreter even when both py2 and py3 are installed.
    try {
      const found = execSync('py -3 -c "import sys; print(sys.executable)"', {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      if (found && fs.existsSync(found)) { pythonBinCache = found; return found; }
    } catch { /* no py launcher */ }
    try {
      // `where python` may return the Windows App Execution Alias stub under
      // WindowsApps — a redirect that opens the Microsoft Store. Skip it.
      const candidates = execSync('where python', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.toLowerCase().includes('windowsapps'));
      const found = candidates[0];
      if (found && fs.existsSync(found)) { pythonBinCache = found; return found; }
    } catch { /* not found */ }
    // Standard per-user / system install locations (python.org + winget) aren't
    // always on PATH and don't register the `py` launcher when scoped to the
    // user. Scan the well-known dirs, newest version first, before giving up.
    const pyRoots = [
      path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python'),
      path.join(process.env.PROGRAMFILES || '', ''),
      'C:\\',
    ];
    for (const root of pyRoots) {
      try {
        const dirs = fs.readdirSync(root)
          .filter((d) => /^Python3\d+$/i.test(d))
          .sort()
          .reverse();
        for (const d of dirs) {
          const exe = path.join(root, d, 'python.exe');
          if (fs.existsSync(exe)) { pythonBinCache = exe; return exe; }
        }
      } catch { /* dir absent */ }
    }
    pythonBinCache = 'python';
    return pythonBinCache;
  }

  // An interactive login shell (-ilc) sources the user's rc files so PATH
  // matches a real terminal — but those rc files (and macOS Terminal's session
  // restore) can print banners like "Restored session: …" to stdout. Wrap the
  // value in a sentinel and extract only what's between the markers, then verify
  // it's a real executable, so banner/MOTD noise can't end up as the spawn path.
  const shell = process.env.SHELL || '/bin/zsh';
  const fromShell = (cmd: string): string | null => {
    try {
      const raw = execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      const m = raw.match(/<<PYBIN:(.*?):PYBIN>>/s);
      const found = m?.[1]?.trim();
      return found && fs.existsSync(found) ? found : null;
    } catch {
      return null;
    }
  };

  const viaLoginShell = fromShell(
    `${JSON.stringify(shell)} -ilc 'printf "<<PYBIN:%s:PYBIN>>" "$(command -v python3)"'`,
  );
  if (viaLoginShell) { pythonBinCache = viaLoginShell; return viaLoginShell; }

  const viaProcessPath = fromShell(
    `/bin/sh -c 'printf "<<PYBIN:%s:PYBIN>>" "$(command -v python3)"'`,
  );
  if (viaProcessPath) { pythonBinCache = viaProcessPath; return viaProcessPath; }

  // Some environments only expose a bare `python`, no `python3` alias (mirrors
  // the same fallback in setup.command, so the two agree on the interpreter).
  // Verify it's actually Python 3 first — `python` can still mean Python 2.
  const python3Check = 'import sys; sys.exit(0 if sys.version_info[0] == 3 else 1)';
  const viaLoginShellBarePython = fromShell(
    `${JSON.stringify(shell)} -ilc 'p="$(command -v python)"; [ -n "$p" ] && "$p" -c ${JSON.stringify(python3Check)} 2>/dev/null && printf "<<PYBIN:%s:PYBIN>>" "$p"'`,
  );
  if (viaLoginShellBarePython) { pythonBinCache = viaLoginShellBarePython; return viaLoginShellBarePython; }

  const viaProcessPathBarePython = fromShell(
    `/bin/sh -c 'p="$(command -v python)"; [ -n "$p" ] && "$p" -c ${JSON.stringify(python3Check)} 2>/dev/null && printf "<<PYBIN:%s:PYBIN>>" "$p"'`,
  );
  if (viaProcessPathBarePython) { pythonBinCache = viaProcessPathBarePython; return viaProcessPathBarePython; }

  pythonBinCache = 'python3';
  return pythonBinCache;
}
