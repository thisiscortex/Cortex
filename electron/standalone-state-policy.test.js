const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  STANDALONE_OUTPUT_FILE_TRACING_EXCLUDES,
  STANDALONE_ROOT_ALLOWLIST,
  assertNoForbiddenStandaloneState,
  findForbiddenStandaloneState,
  findUnreviewedStandaloneRoots,
  isForbiddenStandaloneStatePath,
  removeFinderLitter,
  removeForbiddenStandaloneState,
} = require('./standalone-state-policy');

function writeFixture(root, relative, contents = 'fixture') {
  const target = path.join(root, ...relative.split('/'));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
  return target;
}

test('standalone accepts only reviewed native locale catalogs in messages', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-standalone-locales-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const locale of ['en', 'vi', 'fr']) writeFixture(root, `messages/${locale}.json`, '{}');
  assert.doesNotThrow(() => assertNoForbiddenStandaloneState(root));
  writeFixture(root, 'messages/private.json');
  writeFixture(root, 'messages/backup/en.json');
  assert.deepEqual(findForbiddenStandaloneState(root), ['messages/backup', 'messages/private.json']);
  assert.throws(() => assertNoForbiddenStandaloneState(root), /messages\/private\.json/);
});

test('standalone path policy is root-aware and keeps reviewed source assets', () => {
  for (const relative of [
    '.env',
    '.env.production',
    '.meta-model-api/config.json',
    '.claude/settings.local.json',
    '.CLAUDE/LAUNCH.JSON',
    '.claude/worktrees/task/package.json',
    '.archmap/facts.json',
    '.codegraph/index.json',
    '.next-dev/3100/server/app.js',
    '.bot-codex-123.txt',
    '.subscriber-codex-123.txt',
    'native-automation-service.log',
    'local-signing.pem',
    'install.log',
    'gmail-auto-reply/state.json',
    'google-cloud/credentials/adc.json',
    'google-cloud/credentials/device-key.safe',
    'brain-preferences.json',
    'brain-preferences.json.fixture.tmp',
    'brain-selection-history/session/events.json',
    'reflex-test',
    'reflex-workspaces.json',
    'update.log',
    'app-install-result.json',
    'app-install-result.json.fixture.tmp',
    'tsconfig.next-dev-3100.json',
    'obsidian/Knowledge Graph/Entities/Person/private.md',
    'whatsapp-autoreply/AGENTS.md',
    'whatsapp-autoreply/companies/acme/ledger.csv',
    'whatsapp-autoreply/config/companies.csv',
    'whatsapp-autoreply/config/google-drive.json',
    'whatsapp-autoreply/config/google-reports.json',
    'whatsapp-autoreply/config/google-sheets.json',
    'whatsapp-autoreply/config/future-private-state.bin',
  ]) {
    assert.equal(isForbiddenStandaloneStatePath(relative), true, `${relative} must be rejected`);
  }

  for (const relative of [
    '.claude',
    '.claude/launch.json',
    'addons/example-app/.env.example',
    'fixtures/settings.json',
    'scripts/google-cloud-mcp/credential-vault.mjs',
    'obsidian/.obsidian/app.json',
    'scripts/config/google-drive.json',
    'whatsapp-autoreply',
    'whatsapp-autoreply/config',
    'whatsapp-autoreply/config/companies.example.csv',
  ]) {
    assert.equal(isForbiddenStandaloneStatePath(relative), false, `${relative} must remain packageable`);
  }

  assert.equal(isForbiddenStandaloneStatePath('.CLAUDE\\WORKTREES\\task\\file'), true);
  assert.equal(isForbiddenStandaloneStatePath('../settings.json'), true);
  assert.equal(isForbiddenStandaloneStatePath('/absolute/settings.json'), true);
  assert.equal(isForbiddenStandaloneStatePath('C:\\workspace\\settings.json'), true);
  assert.equal(isForbiddenStandaloneStatePath('safe\0settings.json'), true);
});

test('standalone packaging removes nested runtime credentials, worktrees, and transcripts', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-standalone-policy-'));
  try {
    writeFixture(root, '.env', 'canary-env-secret');
    writeFixture(root, '.meta-model-api/config.json', 'canary-meta-secret');
    writeFixture(root, '.meta-model-api/codex-home/sessions/rollout.jsonl', 'canary-transcript');
    writeFixture(root, '.claude/settings.local.json', 'canary-agent-settings');
    writeFixture(root, '.claude/worktrees/task/package.json', 'canary-worktree');
    writeFixture(root, '.archmap/facts.json', 'canary-generated-facts');
    writeFixture(root, '.next-dev/3100/server.js', 'canary-dev-build');
    writeFixture(root, '.claude/launch.json', 'kept-launch-source');
    writeFixture(root, 'settings.json', 'canary-settings');
    writeFixture(root, 'gmail-auto-reply/state.json', 'canary-mail-activity');
    writeFixture(root, 'google-cloud/credentials/device-key.safe', 'canary-google-device-key');
    writeFixture(root, 'brain-preferences.json', 'canary-brain-preferences');
    writeFixture(root, 'brain-selection-history/session/events.json', 'canary-brain-history');
    writeFixture(root, 'perspectives/neil-patel/transcripts/video.txt', 'canary-perspective-transcript');
    writeFixture(root, 'whatsapp-autoreply/AGENTS.md', 'canary-private-instructions');
    writeFixture(root, 'whatsapp-autoreply/companies/acme/ledger.csv', 'canary-ledger');
    writeFixture(root, 'whatsapp-autoreply/config/companies.csv', 'canary-phones');
    writeFixture(root, 'whatsapp-autoreply/config/google-drive.json', 'canary-drive-state');
    writeFixture(root, 'whatsapp-autoreply/config/google-reports.json', 'canary-report-state');
    writeFixture(root, 'whatsapp-autoreply/config/google-sheets.json', 'canary-sheets-state');
    writeFixture(root, 'whatsapp-autoreply/config/companies.example.csv', 'kept-example-source');
    writeFixture(root, 'scripts/server.mjs', 'kept-script');

    const expected = [
      '.claude/settings.local.json',
      '.claude/worktrees',
      '.archmap',
      '.env',
      '.meta-model-api',
      '.next-dev',
      'brain-preferences.json',
      'brain-selection-history',
      'gmail-auto-reply',
      'google-cloud',
      'perspectives',
      'settings.json',
      'whatsapp-autoreply/AGENTS.md',
      'whatsapp-autoreply/companies',
      'whatsapp-autoreply/config/companies.csv',
      'whatsapp-autoreply/config/google-drive.json',
      'whatsapp-autoreply/config/google-reports.json',
      'whatsapp-autoreply/config/google-sheets.json',
    ].sort();
    assert.deepEqual(findForbiddenStandaloneState(root), expected);
    assert.throws(
      () => assertNoForbiddenStandaloneState(root),
      /\.claude\/settings\.local\.json.*whatsapp-autoreply\/config\/google-sheets\.json/,
    );
    assert.deepEqual(removeForbiddenStandaloneState(root), expected);
    assertNoForbiddenStandaloneState(root);

    assert.equal(fs.readFileSync(path.join(root, '.claude', 'launch.json'), 'utf8'), 'kept-launch-source');
    assert.equal(
      fs.readFileSync(path.join(root, 'whatsapp-autoreply', 'config', 'companies.example.csv'), 'utf8'),
      'kept-example-source',
    );
    assert.equal(fs.readFileSync(path.join(root, 'scripts', 'server.mjs'), 'utf8'), 'kept-script');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('reviewed mixed-root assets cannot be symbolic links to private bytes', { skip: process.platform === 'win32' }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-standalone-policy-links-'));
  try {
    writeFixture(root, 'private/secret.json', 'canary-secret');
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    fs.mkdirSync(path.join(root, 'whatsapp-autoreply', 'config'), { recursive: true });
    fs.symlinkSync(path.join(root, 'private', 'secret.json'), path.join(root, '.claude', 'launch.json'));
    fs.symlinkSync(
      path.join(root, 'private', 'secret.json'),
      path.join(root, 'whatsapp-autoreply', 'config', 'companies.example.csv'),
    );

    assert.deepEqual(findForbiddenStandaloneState(root), [
      '.claude/launch.json',
      'whatsapp-autoreply/config/companies.example.csv',
    ]);
    assert.throws(() => assertNoForbiddenStandaloneState(root), /machine-local Cortex state/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('afterPack refuses to materialize a symlink sourced from forbidden checkout state', { skip: process.platform === 'win32' }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-standalone-materialize-'));
  try {
    const source = path.join(root, 'source');
    const bundle = path.join(root, 'bundle');
    const standalone = path.join(bundle, 'standalone');
    const secret = writeFixture(source, '.claude/settings.local.json', 'canary-secret');
    fs.mkdirSync(standalone, { recursive: true });
    fs.symlinkSync(secret, path.join(standalone, 'apparently-safe.json'));

    const { materializeExternalBundleSymlinks } = require('./after-pack');
    assert.throws(
      () => materializeExternalBundleSymlinks(standalone, bundle, source),
      /Refusing to materialize machine-local Cortex state.*\.claude\/settings\.local\.json/,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Next tracing denylist covers every reported release leak', () => {
  for (const pattern of [
    '.env',
    '.env.*',
    '.claude/settings.local.json*',
    '.claude/worktrees/**',
    '.next/cache/**',
    'whatsapp-autoreply/companies/**',
    'whatsapp-autoreply/config/companies.csv*',
    'whatsapp-autoreply/config/*.json*',
    // Telegram: the session string and api_hash are full account access.
    '.telegram-session',
    '.telegram-session/**',
    '.telegram-credentials.json',
    '.telegram-credentials.json/**',
    'telegram-autoreply/**',
  ]) {
    assert(STANDALONE_OUTPUT_FILE_TRACING_EXCLUDES.includes(pattern), `missing tracing exclusion: ${pattern}`);
  }
});

test('copy and afterPack use the shared standalone policy at release boundaries', () => {
  const copyAssets = fs.readFileSync(path.join(__dirname, 'copy-assets.mjs'), 'utf8');
  const afterPack = fs.readFileSync(path.join(__dirname, 'after-pack.js'), 'utf8');
  const nextConfig = fs.readFileSync(path.join(__dirname, '..', 'next.config.mjs'), 'utf8');

  assert.match(copyAssets, /removeForbiddenStandaloneState\(standalone\)/);
  assert.match(copyAssets, /assertNoForbiddenStandaloneState\(standalone\)/);
  assert.equal((afterPack.match(/assertNoForbiddenStandaloneState\(/g) || []).length >= 3, true);
  assert.match(nextConfig, /STANDALONE_OUTPUT_FILE_TRACING_EXCLUDES/);
});

// STATE_DIR is the repository root in development, so every state path the
// app writes there is a release leak unless the policy names it. Reviewed
// source roots that also hold a nested state path are covered by subtree rules.
// `bot` is the installed support-bundle source, not user state.
const STATE_DIR_SOURCE_ROOTS = new Set(['bot', 'native', 'obsidian', 'scripts', 'whatsapp-autoreply']);

function stateDirStatePaths() {
  const found = new Set();
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules' && !entry.name.startsWith('.')) visit(absolute);
        continue;
      }
      if (!/\.(ts|tsx|js|cjs|mjs)$/.test(entry.name) || /\.test\./.test(entry.name)) continue;
      const source = fs.readFileSync(absolute, 'utf8');
      // Every leading literal segment, so a multi-line join reports its full path.
      // SHARED_STATE_DIR falls back to STATE_DIR (the checkout) in development.
      for (const match of source.matchAll(/path\.join\(\s*(?:SHARED_)?STATE_DIR\s*((?:,\s*['"][^'"]+['"]\s*)+)/g)) {
        found.add([...match[1].matchAll(/['"]([^'"]+)['"]/g)].map((segment) => segment[1]).join('/'));
      }
    }
  };
  for (const root of ['lib', 'app', 'electron']) visit(path.join(__dirname, '..', root));
  return [...found].sort();
}

test('every STATE_DIR state path is forbidden from the standalone tree', () => {
  const statePaths = stateDirStatePaths();
  assert(statePaths.includes('session-forks'), 'the scan must see lib/paths.ts state paths');
  for (const statePath of statePaths) {
    if (STATE_DIR_SOURCE_ROOTS.has(statePath.split('/')[0])) continue;
    assert.equal(
      isForbiddenStandaloneStatePath(statePath),
      true,
      `${statePath} is written under STATE_DIR but not forbidden in electron/standalone-state-policy.js`,
    );
    if (!statePath.includes('/')) {
      assert(
        STANDALONE_OUTPUT_FILE_TRACING_EXCLUDES.includes(statePath)
          || STANDALONE_OUTPUT_FILE_TRACING_EXCLUDES.includes(`${statePath}/**`),
        `${statePath} must also be excluded from Next tracing`,
      );
    }
  }
});

test('the root allowlist never admits state the denylist forbids', () => {
  for (const entry of STANDALONE_ROOT_ALLOWLIST) {
    assert.equal(isForbiddenStandaloneStatePath(entry), false, `${entry} is both allowed and forbidden`);
  }
});

test('conversation state from the v1.0.147–v1.0.160 leak is removed and unreviewed roots fail the build', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-standalone-roots-'));
  try {
    writeFixture(root, 'server.js', 'server');
    writeFixture(root, 'package.json', '{}');
    writeFixture(root, '.next/BUILD_ID', 'id');
    writeFixture(root, '.next/cache/webpack/server-production/0.pack', 'build-cache');
    writeFixture(root, 'session-forks/fork_1/messages.json', 'canary-conversation');
    writeFixture(root, 'session-merges/abc/history/merge_1.json', 'canary-merge');
    writeFixture(root, 'turn-endings.json', 'canary-turns');
    writeFixture(root, 'display-names.json', 'canary-names');
    writeFixture(root, 'perspectives/neil-patel/perspective.md', 'canary-perspective');
    writeFixture(root, '.gitnexus/parse-cache/index.json', 'canary-index');

    assert.deepEqual(removeForbiddenStandaloneState(root), [
      '.gitnexus',
      '.next/cache',
      'display-names.json',
      'perspectives',
      'session-forks',
      'session-merges',
      'turn-endings.json',
    ]);
    assertNoForbiddenStandaloneState(root);

    // Development audit/preview evidence is now an explicit forbidden root,
    // and remains unreviewed by the runtime allowlist as a second defense.
    writeFixture(root, 'docs/audits/ui-perf/run-1.json', 'canary-audit');
    assert.deepEqual(findUnreviewedStandaloneRoots(root), ['docs']);
    assert.throws(() => assertNoForbiddenStandaloneState(root), /(?:unreviewed top-level entries|machine-local Cortex state): docs/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Next's file tracer cannot evaluate an imported or parameter directory, so
// path.resolve() over a template such as `${name}.json` becomes a wildcard
// anchored at the build checkout. That is how session state (v1.0.147–v1.0.161)
// and checkout .jsonl files were pulled into the app. Use path.join instead.
test('server code never calls path.resolve() on a template literal', () => {
  const offenders = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules' && !entry.name.startsWith('.')) visit(absolute);
        continue;
      }
      if (!/\.(ts|tsx|js|cjs|mjs)$/.test(entry.name) || /\.test\./.test(entry.name)) continue;
      // Blank out comments, keeping line numbers; a URL's `://` is not a comment.
      const source = fs.readFileSync(absolute, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
        .replace(/(^|\s)\/\/.*$/gm, '$1');
      // Only a template inside the call's own arguments, so stop at its `)`.
      for (const match of source.matchAll(/path\.resolve\([^;)]*?`[^`]*\$\{/g)) {
        const line = source.slice(0, match.index).split('\n').length;
        offenders.push(`${path.relative(path.join(__dirname, '..'), absolute)}:${line}`);
      }
    }
  };
  for (const root of ['lib', 'app']) visit(path.join(__dirname, '..', root));
  assert.deepEqual(offenders, [], `use path.join instead of path.resolve with a template: ${offenders.join(', ')}`);
});

test('Finder litter never fails packaging, even when it reappears before a check', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-standalone-finder-'));
  try {
    fs.writeFileSync(path.join(root, 'server.js'), '');
    fs.writeFileSync(path.join(root, '.DS_Store'), 'x');
    fs.writeFileSync(path.join(root, '._server.js'), 'x');
    assert.doesNotThrow(() => assertNoForbiddenStandaloneState(root));
    assert.deepEqual(fs.readdirSync(root), ['server.js']);
    // Finder writes it again (e.g. into the packaged copy): the next check drops it too.
    fs.writeFileSync(path.join(root, '.DS_Store'), 'x');
    assert.deepEqual(removeFinderLitter(root), ['.DS_Store']);
    // A real unreviewed entry still fails.
    fs.writeFileSync(path.join(root, 'notes.txt'), 'x');
    assert.throws(() => assertNoForbiddenStandaloneState(root), /unreviewed top-level entries: notes\.txt/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
