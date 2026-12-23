import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installSupportRuntime } from './install-support-runtime.mjs';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-runtime-upgrade-'));
try {
  function fixture(name) {
    const root = path.join(scratch, name);
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'cortex-support-runtime', dependencies: { canary: '1.0.0' } }));
    fs.writeFileSync(path.join(root, 'bun.lock'), '{}');
    fs.writeFileSync(path.join(root, 'support-runtime.json'), JSON.stringify({ schemaVersion: 1, imports: [{ file: 'subscriber/index.js', specifier: 'canary' }] }));
    fs.mkdirSync(path.join(root, 'node_modules/obsolete-build-package'), { recursive: true });
    fs.writeFileSync(path.join(root, 'settings.json'), 'user-settings-canary');
    return root;
  }
  const install = (manager, args, options) => {
    assert.ok(['bun', 'npm'].includes(manager));
    assert.deepEqual(args, manager === 'bun' ? ['install', '--production', '--frozen-lockfile'] : ['install', '--omit=dev']);
    assert.equal(options.env.PUPPETEER_SKIP_DOWNLOAD, 'true',
      'support installation must not make the desktop installer depend on Puppeteer browser downloads');
    fs.mkdirSync(path.join(options.cwd, 'node_modules/canary'), { recursive: true });
    fs.writeFileSync(path.join(options.cwd, 'node_modules/canary/index.js'), 'module.exports = 1;');
    fs.writeFileSync(path.join(options.cwd, 'node_modules/canary/index.d.ts'), 'types only');
    fs.writeFileSync(path.join(options.cwd, 'node_modules/canary/index.js.map'), 'debug only');
    fs.writeFileSync(path.join(options.cwd, 'node_modules/canary/LICENSE'), 'license canary');
    fs.writeFileSync(path.join(options.cwd, 'node_modules/canary/data.map'), 'runtime data canary');
    fs.mkdirSync(path.join(options.cwd, 'node_modules/fluent-ffmpeg/coverage'), { recursive: true });
    fs.writeFileSync(path.join(options.cwd, 'node_modules/fluent-ffmpeg/coverage/report.html'), 'report only');
    return { status: 0 };
  };
  for (const manager of ['bun', 'npm']) {
    const root = fixture(manager);
    installSupportRuntime(root, manager, install);
    assert.ok(fs.existsSync(path.join(root, 'node_modules/canary/index.js')));
    assert.ok(!fs.existsSync(path.join(root, 'node_modules/canary/index.d.ts')));
    assert.ok(!fs.existsSync(path.join(root, 'node_modules/canary/index.js.map')));
    assert.ok(!fs.existsSync(path.join(root, 'node_modules/fluent-ffmpeg/coverage')));
    assert.ok(fs.existsSync(path.join(root, 'node_modules/canary/LICENSE')));
    assert.ok(fs.existsSync(path.join(root, 'node_modules/canary/data.map')));
    assert.ok(!fs.existsSync(path.join(root, 'node_modules/obsolete-build-package')));
    assert.equal(fs.readFileSync(path.join(root, 'settings.json'), 'utf8'), 'user-settings-canary');
    installSupportRuntime(root, manager, install);
    assert.ok(!fs.readdirSync(root).some(name => name.startsWith('.support-runtime-')));
  }
  const bunRetry = fixture('bun-retry');
  let bunAttempts = 0;
  installSupportRuntime(bunRetry, 'bun', (manager, args, options) => {
    assert.equal(manager, 'bun');
    assert.equal(options.env.PUPPETEER_SKIP_DOWNLOAD, 'true');
    bunAttempts += 1;
    if (bunAttempts === 1) return { status: 1 };
    assert.deepEqual(args, ['install']);
    fs.mkdirSync(path.join(options.cwd, 'node_modules/canary'), { recursive: true });
    fs.writeFileSync(path.join(options.cwd, 'node_modules/canary/index.js'), 'module.exports = 1;');
    return { status: 0 };
  });
  assert.equal(bunAttempts, 2);
  assert.ok(fs.existsSync(path.join(bunRetry, 'node_modules/canary/index.js')));
  for (const failure of ['package-manager', 'missing-import']) {
    const root = fixture(failure);
    assert.throws(() => installSupportRuntime(root, 'bun', (_, __, options) => {
      if (failure === 'missing-import') fs.mkdirSync(path.join(options.cwd, 'node_modules'));
      return { status: failure === 'package-manager' ? 1 : 0 };
    }));
    assert.ok(fs.existsSync(path.join(root, 'node_modules/obsolete-build-package')));
    assert.equal(fs.readFileSync(path.join(root, 'settings.json'), 'utf8'), 'user-settings-canary');
  }
  const crashed = fixture('interrupted-swap');
  const staleStage = path.join(crashed, '.support-runtime-stage-abandoned');
  fs.mkdirSync(staleStage);
  fs.writeFileSync(path.join(staleStage, '.cortex-support-stage.json'), JSON.stringify({ schema: 1, pid: 2147483647 }));
  fs.renameSync(path.join(crashed, 'node_modules'), path.join(crashed, '.support-runtime-backup'));
  fs.writeFileSync(path.join(crashed, '.support-runtime-install.lock'), '2147483647');
  assert.throws(() => installSupportRuntime(crashed, 'bun', () => ({ status: 1 })));
  assert.ok(fs.existsSync(path.join(crashed, 'node_modules/obsolete-build-package')));
  assert.ok(!fs.existsSync(staleStage));
  const busy = fixture('busy');
  fs.writeFileSync(path.join(busy, '.support-runtime-install.lock'), String(process.pid));
  assert.throws(() => installSupportRuntime(busy, 'bun', install), /already running/);
  const source = fixture('source');
  fs.mkdirSync(path.join(source, 'app'));
  fs.writeFileSync(path.join(source, 'next.config.mjs'), '');
  assert.throws(() => installSupportRuntime(source, 'bun', install), /source checkout/);
  const unsafe = fixture('symlink');
  fs.rmSync(path.join(unsafe, 'node_modules'), { recursive: true });
  fs.symlinkSync(path.join(busy, 'node_modules'), path.join(unsafe, 'node_modules'), 'dir');
  assert.throws(() => installSupportRuntime(unsafe, 'bun', install), /Unsafe/);

  console.log('Support upgrade: PASS (activation, reclamation, failure/recovery, source/symlink/lock guards)');
} finally { fs.rmSync(scratch, { recursive: true, force: true }); }
