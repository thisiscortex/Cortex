'use strict';

// A real Windows shell round trip, separate from provider/UI qualification.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

if (process.platform !== 'win32') {
  console.log('SKIP Windows native shortcut round trip on this platform.');
} else if (!process.versions.electron) {
  const { spawnSync } = require('node:child_process');
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-installed-app-shortcut-'));
  env.CORTEX_WINDOWS_SHORTCUT_TEST_ROOT = root;
  try {
    const result = spawnSync(require('electron'), [__filename], { env, stdio: 'inherit', windowsHide: true, timeout: 45_000 });
    if (result.error) console.error(result.error.message);
    process.exitCode = result.status ?? 1;
  } finally {
    // Chromium owns profile locks until its process exits, including on Windows.
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
  }
} else {
  const { app, shell } = require('electron');
  const { createLauncher, removeLaunchers, windowsLauncherArguments } = require('../electron/installed-app-launchers');
  const root = process.env.CORTEX_WINDOWS_SHORTCUT_TEST_ROOT;
  assert(root && path.dirname(root) === os.tmpdir() && path.basename(root).startsWith('cortex-installed-app-shortcut-'));
  // The verifier must not touch the user's desktop profile or singleton.
  app.setPath('userData', path.join(root, 'electron-state'));
  const timeout = setTimeout(() => app.exit(1), 35_000);
  app.whenReady().then(async () => {
    try {
      const launcherRoot = path.join(root, "QA & O'Brien", 'Appliqué é');
      const entry = path.join(root, 'source & project');
      const id = randomUUID();
      const record = { id, title: 'Dashboard ? <win> : | * " demo.', icon: { symbol: 'grid', background: '#334455', accent: '#ffffff' } };
      const options = { shell, productName: 'Cortex QA', productId: 'cortex', appId: 'com.local.cortex.qa', launcherRoot, hostExecutable: process.execPath, hostAppPath: entry, developmentShell: true };
      const shortcut = await createLauncher(record, options);
      assert.equal(path.basename(shortcut), 'Dashboard win demo.lnk');
      const details = shell.readShortcutLink(shortcut);
      assert.equal(details.target.toLowerCase(), process.execPath.toLowerCase());
      assert.equal(details.args, `"${entry}" --installed-app-shell=${id} --installed-app-development --installed-app-product=cortex`);
      assert.equal(details.appUserModelId, `com.local.cortex.qa.installed-app.${id}`);
      assert.equal(details.cwd.toLowerCase(), path.dirname(process.execPath).toLowerCase());
      assert.equal(details.icon, path.join(path.dirname(shortcut), 'AppIcon.ico'));
      assert(fs.statSync(details.icon).size > 1024);
      assert.equal(windowsLauncherArguments(id, 'C:\\source\\'), `"C:\\source\\\\" --installed-app-shell=${id}`);
      // Reconciliation replaces the old title and packaged launchers omit the
      // development entry. Reserved DOS filenames remain valid shortcuts.
      const renamed = await createLauncher({ ...record, title: 'CON' }, { ...options, hostAppPath: null, developmentShell: false });
      assert.equal(path.basename(renamed), 'App CON.lnk');
      assert(!fs.existsSync(shortcut));
      assert.equal(shell.readShortcutLink(renamed).args, `--installed-app-shell=${id}`);
      await assert.rejects(createLauncher(record, { ...options, shell: { writeShortcutLink: () => false } }), /could not create/);
      removeLaunchers(record, options.productName, 'win32', launcherRoot);
      assert(!fs.existsSync(path.join(launcherRoot, id)));
      console.log('PASS real Windows shortcut: Unicode/spaces/metacharacters, title sanitation, dev/package args, AUMID, icon, reconciliation, failure propagation and removal.');
    } catch (error) {
      console.error(error.stack || error);
      process.exitCode = 1;
    } finally {
      clearTimeout(timeout);
      app.exit(process.exitCode || 0);
    }
  }).catch((error) => { console.error(error); app.exit(1); });
}
