const fs = require('fs');
const path = require('path');

// Runtime state can live at the repository root during development. Next's
// file tracer must never turn that machine-local state into release content.
// These entries are root-relative on purpose: a source fixture named
// `settings.json` below an owned package must not be removed.
const FORBIDDEN_STANDALONE_ROOT_ENTRIES = Object.freeze([
  '.antigravity-sdk',
  '.archmap',
  // Developer tooling metadata: source history and code indexes, never runtime.
  '.git',
  '.gitnexus',
  '.impeccable',
  '.mcp-ui',
  '.visualize',
  // Maintained prose and development audit/preview evidence are source-only.
  'docs',
  // Conversation state. cortex-v1.0.147 through v1.0.160 shipped these because
  // they were missing here; the STATE_DIR coverage test now catches omissions.
  'display-names.json',
  'chat-locks',
  'inbound-calls',
  'local-concierge',
  // Rust sources and their target/ tree; the app ships only the signed binary.
  'native',
  'session-forks',
  'session-metadata',
  'session-merges',
  'session-pins.json',
  'skool-social',
  // Holds the dashboard auth session and renderer/MCP tokens.
  'sweet-wallet-dashboard',
  'turn-endings.json',
  '.bot-log.txt',
  '.bot-qr.txt',
  '.bot-reminders.json',
  '.bot-state.json',
  '.bot.pid',
  '.claude-remote-control.pid',
  // Telegram sidecar. `.telegram-session` and `.telegram-credentials.json` are
  // secrets: the session string alone can read every message and send as the
  // linked account, so neither may ever reach a release or support archive.
  '.telegram-bot-log.txt',
  '.telegram-bot-qr.txt',
  '.telegram-bot-state.json',
  '.telegram-bot.pid',
  '.telegram-credentials.json',
  '.telegram-session',
  '.codex-browser-profile',
  '.codex-daemon.log',
  '.codex-headless-debug.png',
  '.codex-login.log',
  '.codex-spike.log',
  '.codex-spike-status.json',
  '.codex-spike.png',
  '.codex-turn-claims.json',
  '.codegraph',
  '.cortex-run',
  '.goal-eval',
  '.internal-browser-profile',
  '.internal-browser-profiles',
  '.local-llm',
  '.meta-model-api',
  '.next-dev',
  '.turn-baselines',
  '.ui-config.json',
  '.uploads',
  '.wwebjs_auth',
  '.wwebjs_cache',
  'ai-trader-monitor-snapshot.json',
  'approvals.json',
  'app-install-result.json',
  'apps',
  'appstore-subscription.json',
  'bot.log',
  'callbot-update-cache.json',
  'claude-account.json',
  'claude-cli-login.log',
  'claude-cli-login.log.1',
  'claude-remote-control.json',
  'computer-control.stop',
  'conversation-graphs',
  'crucix-dispatch-state.json',
  'crucix-subscriptions.json',
  'gmail-auto-reply',
  'goals.json',
  'google-cloud',
  'install.log',
  'logs',
  'memory',
  'native-automations.json',
  'project-pins.json',
  'project-tags.json',
  'perspectives',
  'brain-preferences.json',
  'brain-selection-history',
  'reflex-test',
  'reflex-workspaces.json',
  'recordings',
  'security',
  'session-settings.json',
  'sessions.json',
  'settings.json',
  'signing',
  'subscriber.log',
  'update.log',
  'telegram-bot.log',
  'usage-cache.json',
  'voice-tts',
  'voice-history',
  'whatsapp-accounts',
  'whatsapp-accounts.json',
]);

// These are mutable subtrees below otherwise legitimate source roots. Keep the
// match path-aware so, for example, the checked-in Obsidian configuration
// remains packageable.
const FORBIDDEN_STANDALONE_SUBTREES = Object.freeze([
  // Next build caches are trace inputs only; shipping them inflated v1.0.216
  // standalone output by more than 3 GiB without adding runtime behavior.
  '.next/cache',
  // Local app/runtime checkouts are replaceable caches, never release input.
  'addons/w3i-hedge-fund',
  // Rust build output can contain thousands of generated files. Tracing it
  // wastes several GiB of heap even though the standalone allowlist rejects it.
  'core/target',
  'obsidian/Knowledge Graph',
  // Unlike whatsapp-autoreply/, this directory has no tracked source to keep:
  // it is created at runtime and holds only the generated persona and CLI state.
  'telegram-autoreply',
]);

// Only reviewed, tracked source files are allowed in these roots. This
// allowlist makes future files fail closed without banning `.claude` or every
// JSON/CSV file in the application.
const SCOPED_STANDALONE_SOURCE_ALLOWLISTS = Object.freeze({
  // Native Electron menus read these catalogs from the packaged standalone tree.
  messages: Object.freeze([
    'messages',
    'messages/en.json',
    'messages/vi.json',
    'messages/fr.json',
  ]),
  '.claude': Object.freeze([
    '.claude',
    '.claude/launch.json',
  ]),
  'whatsapp-autoreply': Object.freeze([
    'whatsapp-autoreply',
    'whatsapp-autoreply/config',
    'whatsapp-autoreply/config/companies.example.csv',
  ]),
});

// Tracing exclusions are the early defense. The recursive predicate below is
// still authoritative after the build because Next may copy environment files
// outside normal output-file tracing.
const STANDALONE_OUTPUT_FILE_TRACING_EXCLUDES = Object.freeze([
  ...FORBIDDEN_STANDALONE_ROOT_ENTRIES.flatMap((entry) => [entry, `${entry}/**`]),
  '.env',
  '.env.*',
  '.DS_Store',
  '**/.DS_Store',
  'app-install-result.json.*.tmp',
  'brain-preferences.json.*.tmp',
  'tsconfig.next-dev-*.json',
  '.next/cache/**',
  '*.pem',
  '.app.log',
  'native-automation-service.log',
  'native-automation-service.error.log',
  '.bot-codex-*',
  '.subscriber-codex-*',
  '.claude/settings.local.json*',
  '.claude/worktrees/**',
  'obsidian/Knowledge Graph/**',
  'telegram-autoreply/**',
  'whatsapp-autoreply/AGENTS.md',
  'whatsapp-autoreply/companies/**',
  'whatsapp-autoreply/config/companies.csv*',
  'whatsapp-autoreply/config/*.json*',
]);

const LOWER_ROOT_ENTRIES = new Set(FORBIDDEN_STANDALONE_ROOT_ENTRIES.map((entry) => entry.toLowerCase()));
const LOWER_SUBTREES = FORBIDDEN_STANDALONE_SUBTREES.map((entry) => entry.toLowerCase());
const LOWER_SCOPED_ALLOWLISTS = Object.entries(SCOPED_STANDALONE_SOURCE_ALLOWLISTS).map(([scope, allowed]) => ({
  scope: scope.toLowerCase(),
  allowed: new Set(allowed),
}));
const POLICY_SCAN_ROOTS = Object.freeze([
  ...LOWER_SUBTREES,
  ...LOWER_SCOPED_ALLOWLISTS.map(({ scope }) => scope),
]);

// The only top-level entries a release standalone tree may contain. The
// denylist above only stops state it already names, so a new state file or a
// tracer wildcard used to ship silently; anything not reviewed here now fails
// the build instead. Add an entry only for a runtime input you have reviewed.
const STANDALONE_ROOT_ALLOWLIST = Object.freeze([
  // Next.js standalone output.
  '.next',
  'node_modules',
  'package.json',
  'server.js',
  // Copied in by electron/copy-assets.mjs.
  'addons',
  'call-assistant-assets',
  'cortex-builder-assets',
  'cortex-skills',
  // Only electron/app-plugins/w3i-hedge-fund/runtime, byte-verified by
  // electron/w3i-hedge-fund-packaging.js.
  'electron',
  'ios-simulator',
  'mcp-ui-assets',
  'miniapp-cli-sdk',
  'public',
  'scripts',
  'voice-assets',
  // Traced runtime inputs and the release version stamp.
  'fixtures',
  'lib',
  'products',
  'release-notes.json', // Static import in lib/release-notes.ts for /api/release-notes.
  'version.json',
  // Mixed roots whose contents SCOPED_STANDALONE_SOURCE_ALLOWLISTS reviews.
  ...Object.keys(SCOPED_STANDALONE_SOURCE_ALLOWLISTS),
]);
const LOWER_ROOT_ALLOWLIST = new Set(STANDALONE_ROOT_ALLOWLIST.map((entry) => entry.toLowerCase()));

function findUnreviewedStandaloneRoots(standaloneRoot) {
  return fs.readdirSync(standaloneRoot)
    .filter((entry) => !LOWER_ROOT_ALLOWLIST.has(entry.toLowerCase()))
    .sort((left, right) => left.localeCompare(right));
}

function normalizeStandaloneRelativePath(relativePath) {
  if (typeof relativePath !== 'string' || relativePath.includes('\0')) return null;
  const slashPath = relativePath.replace(/\\/g, '/').replace(/^\.\/+/, '');
  if (!slashPath || slashPath === '.') return '';
  if (slashPath.startsWith('/') || /^[a-z]:\//i.test(slashPath)) return null;
  const normalized = path.posix.normalize(slashPath).replace(/\/$/, '');
  if (normalized === '..' || normalized.startsWith('../')) return null;
  return normalized;
}

function isAtOrBelow(relativePath, root) {
  return relativePath === root || relativePath.startsWith(`${root}/`);
}

function isForbiddenStandaloneStatePath(relativePath) {
  const normalized = normalizeStandaloneRelativePath(relativePath);
  // An absolute/traversing/NUL path is never a valid standalone-relative
  // candidate. Treat it as forbidden so any future caller fails closed.
  if (normalized === null) return true;
  if (!normalized) return false;
  const lower = normalized.toLowerCase();

  const [rootEntry] = lower.split('/');
  if (LOWER_ROOT_ENTRIES.has(rootEntry)) return true;
  if ((rootEntry.startsWith('app-install-result.json.') || rootEntry.startsWith('brain-preferences.json.')) && rootEntry.endsWith('.tmp')) return true;
  if (!lower.includes('/') && (
    lower === '.app.log'
    || lower === 'native-automation-service.log'
    || lower === 'native-automation-service.error.log'
    || lower.endsWith('.pem')
    || lower.startsWith('.bot-codex-')
    || lower.startsWith('.subscriber-codex-')
  )) return true;
  if (rootEntry === '.env' || rootEntry.startsWith('.env.')) return true;
  if (!lower.includes('/') && /^tsconfig\.next-dev-[^/]+\.json$/i.test(lower)) return true;
  if (LOWER_SUBTREES.some((subtree) => isAtOrBelow(lower, subtree))) return true;

  for (const { scope, allowed } of LOWER_SCOPED_ALLOWLISTS) {
    if (!isAtOrBelow(lower, scope)) continue;
    return !allowed.has(normalized);
  }
  return false;
}

function mayContainForbiddenStandaloneState(relativePath) {
  const normalized = normalizeStandaloneRelativePath(relativePath);
  if (normalized === null) return true;
  const lower = normalized.toLowerCase();
  return POLICY_SCAN_ROOTS.some((root) => (
    lower === root
    || root.startsWith(`${lower}/`)
    || lower.startsWith(`${root}/`)
  ));
}

function findForbiddenStandaloneState(standaloneRoot) {
  const present = [];

  function visit(absoluteDirectory, relativeDirectory = '') {
    const entries = fs.readdirSync(absoluteDirectory, { withFileTypes: true });
    for (const entry of entries) {
      const relative = relativeDirectory
        ? `${relativeDirectory}/${entry.name}`
        : entry.name;
      // The reviewed files inside mixed source/state roots must be real files,
      // not aliases whose bytes come from an unreviewed private path.
      if (
        isForbiddenStandaloneStatePath(relative)
        || (entry.isSymbolicLink() && mayContainForbiddenStandaloneState(relative))
      ) {
        present.push(relative);
        continue;
      }
      if (entry.isDirectory() && mayContainForbiddenStandaloneState(relative)) {
        visit(path.join(absoluteDirectory, entry.name), relative);
      }
    }
  }

  visit(standaloneRoot);
  return present.sort((left, right) => left.localeCompare(right));
}

function removeForbiddenStandaloneState(standaloneRoot) {
  const removed = findForbiddenStandaloneState(standaloneRoot);
  for (const relative of removed) {
    fs.rmSync(path.join(standaloneRoot, ...relative.split('/')), { recursive: true, force: true });
  }
  return removed;
}

// Finder writes .DS_Store into any folder that is open or being browsed, at
// any moment, including the packaged copy inside the .app while it is being
// assembled. It is never a runtime input, so packaging drops it right before
// each check instead of failing a release over it.
const FINDER_LITTER = /^(?:\.DS_Store|\._.+)$/;

function removeFinderLitter(standaloneRoot) {
  const removed = [];
  for (const entry of fs.readdirSync(standaloneRoot)) {
    if (!FINDER_LITTER.test(entry)) continue;
    fs.rmSync(path.join(standaloneRoot, entry), { force: true });
    removed.push(entry);
  }
  return removed;
}

function assertNoForbiddenStandaloneState(standaloneRoot) {
  removeFinderLitter(standaloneRoot);
  const present = findForbiddenStandaloneState(standaloneRoot);
  if (present.length) {
    throw new Error(`Standalone output contains machine-local Cortex state: ${present.join(', ')}`);
  }
  const unreviewed = findUnreviewedStandaloneRoots(standaloneRoot);
  if (unreviewed.length) {
    throw new Error(
      `Standalone output contains unreviewed top-level entries: ${unreviewed.join(', ')}. `
      + 'They are usually checkout files pulled in by a Next file-tracing wildcard. Keep them out of the '
      + 'trace, or, only for a reviewed runtime input, add them to STANDALONE_ROOT_ALLOWLIST in '
      + 'electron/standalone-state-policy.js.',
    );
  }
}

module.exports = {
  FORBIDDEN_STANDALONE_ROOT_ENTRIES,
  FORBIDDEN_STANDALONE_SUBTREES,
  SCOPED_STANDALONE_SOURCE_ALLOWLISTS,
  STANDALONE_OUTPUT_FILE_TRACING_EXCLUDES,
  STANDALONE_ROOT_ALLOWLIST,
  assertNoForbiddenStandaloneState,
  findForbiddenStandaloneState,
  findUnreviewedStandaloneRoots,
  isForbiddenStandaloneStatePath,
  removeFinderLitter,
  removeForbiddenStandaloneState,
};
