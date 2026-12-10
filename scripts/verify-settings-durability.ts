/**
 * settings.json must survive a failed read and a crash mid-write.
 *
 * Regression for: uninstalling Telegram Auto-reply in a long-running app also
 * hid the WhatsApp auto-reply panel. Any read failure made loadSettings()
 * return defaults, and the uninstall's read-modify-write then saved those
 * defaults, wiping installedProducts['whatsapp-autoreply'].
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const scratchRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-settings-durability-'));
const stateRoot = path.join(scratchRoot, 'first-run-state');
process.env.CORTEX_PROJECT_DIR = stateRoot;
const canChmod = process.platform !== 'win32' && process.getuid?.() !== 0;

try {
  // lib/paths resolves SETTINGS_FILE at import time, so import after the env.
  const { loadSettings, saveSettings } = await import('../lib/settings');
  const { clearMessengerProviders } = await import('../lib/messengers/lifecycle');
  const settingsFile = path.join(stateRoot, 'settings.json');
  const forgetCache = () => { globalThis.__cortexSettingsLastGood = undefined; };
  const strayTempFiles = () => fs.readdirSync(stateRoot).filter((name) => name.endsWith('.tmp'));

  // A missing state directory is a first run: defaults, and reading alone
  // creates nothing. The first save owns creating the directory atomically.
  assert.deepEqual(loadSettings().installedProducts, {});
  assert.equal(fs.existsSync(stateRoot), false, 'reading must not create the state directory');
  assert.equal(fs.existsSync(settingsFile), false, 'reading must not create settings.json');

  // Writes are atomic: valid JSON, no leftover temp file, permissions kept.
  const both = { 'whatsapp-autoreply': true, 'telegram-autoreply': true };
  saveSettings({ ...loadSettings(), installedProducts: both, defaultProvider: 'codex', fontScale: 1.3 });
  assert.equal(fs.existsSync(stateRoot), true, 'the first save must create the state directory');
  assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile, 'utf8')).installedProducts, both);
  assert.equal(loadSettings().defaultProvider, 'codex');
  assert.equal(loadSettings().fontScale, 1.3);
  assert.deepEqual(strayTempFiles(), []);
  if (canChmod) {
    fs.chmodSync(settingsFile, 0o640);
    saveSettings(loadSettings());
    assert.equal(fs.statSync(settingsFile).mode & 0o777, 0o640, 'the rename must keep the file mode');
  }

  // The reported bug: a read fails during an uninstall's read-modify-write.
  if (canChmod) {
    fs.chmodSync(settingsFile, 0o000);
    const during = loadSettings();
    fs.chmodSync(settingsFile, 0o640);
    assert.equal(during.installedProducts['whatsapp-autoreply'], true,
      'a failed read must answer with the last good settings, not defaults');
    const next = { ...during.installedProducts };
    delete next['telegram-autoreply'];
    saveSettings({ ...during, installedProducts: next });
    assert.deepEqual(loadSettings().installedProducts, { 'whatsapp-autoreply': true },
      'uninstalling Telegram must keep WhatsApp installed');
  }

  // A torn file (another process mid-write) is not treated as corruption while
  // a good copy is known: no quarantine, no defaults.
  const intact = fs.readFileSync(settingsFile, 'utf8');
  fs.writeFileSync(settingsFile, '');
  const transient = loadSettings();
  assert.equal(transient.installedProducts['whatsapp-autoreply'], true);
  assert.equal(transient.defaultProvider, 'codex', 'a transient read failure lost the provider preference');
  assert.equal(transient.fontScale, 1.3, 'a transient read failure lost the font preference');
  assert.equal(fs.readdirSync(stateRoot).some((name) => name.includes('.corrupt-')), false);
  fs.writeFileSync(settingsFile, intact);

  // Returned settings are copies: mutating one must not leak into the cache.
  if (canChmod) {
    const copy = loadSettings();
    copy.installedProducts.mutated = true;
    fs.chmodSync(settingsFile, 0o000);
    const cached = loadSettings();
    fs.chmodSync(settingsFile, 0o640);
    assert.equal(cached.installedProducts.mutated, undefined);
  }

  // Without a known good copy, an unreadable file fails the call rather than
  // returning defaults that a caller could save over the intact file.
  if (canChmod) {
    forgetCache();
    fs.chmodSync(settingsFile, 0o000);
    assert.throws(() => loadSettings());
    fs.chmodSync(settingsFile, 0o640);
    assert.equal(fs.readFileSync(settingsFile, 'utf8'), intact, 'the file must be untouched');
  }

  // A genuinely corrupt file at startup is moved aside, then defaults apply.
  forgetCache();
  fs.writeFileSync(settingsFile, '{"installedProducts": {"whatsapp-autoreply": tr');
  assert.deepEqual(loadSettings().installedProducts, {});
  const quarantined = fs.readdirSync(stateRoot).filter((name) => name.startsWith('settings.json.corrupt-'));
  assert.equal(quarantined.length, 1, 'the corrupt file must be preserved for recovery');
  assert.equal(fs.existsSync(settingsFile), false);

  // Clearing Telegram's providers must leave WhatsApp's alone.
  const base = loadSettings();
  saveSettings({
    ...base,
    installedProducts: { 'whatsapp-autoreply': true },
    autoReplyProviders: { ...base.autoReplyProviders, claude: true },
  });
  clearMessengerProviders('telegram-autoreply');
  const afterClear = loadSettings();
  assert.equal(afterClear.autoReplyProviders.claude, true);
  assert.equal(afterClear.autoReplyEnabled, true);
  assert.equal(afterClear.installedProducts['whatsapp-autoreply'], true);

  console.log(`settings durability: ok${canChmod ? '' : ' (permission cases skipped on this platform)'}`);
} finally {
  fs.rmSync(scratchRoot, { recursive: true, force: true });
}
