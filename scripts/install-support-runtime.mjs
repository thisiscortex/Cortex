import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

function regular(file, directory = false) {
  const stat = fs.lstatSync(file);
  if (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile())) {
    throw new Error(`Unsafe support runtime path: ${path.basename(file)}`);
  }
}

function validateRuntime(stage, inventory, manifest) {
  const modules = fs.realpathSync(path.join(stage, 'node_modules')) + path.sep;
  for (const { file, specifier } of inventory.imports) {
    const moduleRequire = createRequire(path.join(stage, file));
    try {
      if (!fs.realpathSync(moduleRequire.resolve(specifier)).startsWith(modules)) {
        throw new Error(`Runtime import escaped staged modules: ${specifier}`);
      }
    } catch (error) {
      const name = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0];
      if (manifest.optionalDependencies?.[name] && error.code === 'MODULE_NOT_FOUND') continue;
      throw error;
    }
  }
}

/** Release runtime only: keep executable JS/data/licenses, drop development assets. */
function pruneRuntimeAssets(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    // Bun's package links are visited through their real .bun directories;
    // never follow a link into a package cache or another user's directory.
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (entry.name === 'coverage' && path.basename(directory) === 'fluent-ffmpeg') fs.rmSync(file, { recursive: true });
      else pruneRuntimeAssets(file);
    } else if (/\.d\.[cm]?ts$/.test(entry.name)
      || /\.(?:[cm]?js|css|d\.[cm]?ts)\.map$/.test(entry.name)) fs.unlinkSync(file);
  }
}

/** Replace only generated release dependencies, after installation/readback. */
export function installSupportRuntime(root, manager, run = spawnSync) {
  root = fs.realpathSync(root);
  if (fs.existsSync(path.join(root, 'app')) && fs.existsSync(path.join(root, 'next.config.mjs'))) {
    throw new Error('Support runtime migration cannot run in a source checkout');
  }
  if (!['bun', 'npm'].includes(manager)) throw new Error('Invalid support package manager');
  for (const name of ['package.json', 'bun.lock', 'support-runtime.json']) regular(path.join(root, name));
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const inventory = JSON.parse(fs.readFileSync(path.join(root, 'support-runtime.json'), 'utf8'));
  if (manifest.name !== 'cortex-support-runtime' || manifest.devDependencies || manifest.scripts?.postinstall
    || inventory.schemaVersion !== 1 || !Array.isArray(inventory.imports)) {
    throw new Error('Not a generated Cortex support runtime');
  }
  const modules = path.join(root, 'node_modules');
  const backup = path.join(root, '.support-runtime-backup');
  const lock = path.join(root, '.support-runtime-install.lock');
  if (fs.existsSync(lock)) {
    regular(lock);
    const pid = Number(fs.readFileSync(lock, 'utf8'));
    if (!Number.isSafeInteger(pid) || pid < 1) throw new Error('Invalid support runtime install lock');
    let alive = true;
    try { process.kill(pid, 0); } catch (error) { if (error.code === 'ESRCH') alive = false; }
    if (alive) throw new Error('Support runtime installation already running');
    fs.unlinkSync(lock);
  }
  fs.writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
  let stage;
  try {
    // A killed installer can leave a staged generated tree. Reclaim only
    // marked stages whose owning process no longer exists.
    for (const name of fs.readdirSync(root).filter(name => name.startsWith('.support-runtime-stage-'))) {
      const abandoned = path.join(root, name);
      const receipt = path.join(abandoned, '.cortex-support-stage.json');
      if (!fs.existsSync(receipt)) continue;
      regular(abandoned, true); regular(receipt);
      const owner = JSON.parse(fs.readFileSync(receipt, 'utf8'));
      if (owner.schema !== 1 || !Number.isSafeInteger(owner.pid) || owner.pid < 1) continue;
      try { process.kill(owner.pid, 0); }
      catch (error) { if (error.code === 'ESRCH') fs.rmSync(abandoned, { recursive: true }); }
    }
    // Recover an interruption between the two renames before installing again.
    if (fs.existsSync(backup)) {
      regular(backup, true);
      if (!fs.existsSync(modules)) fs.renameSync(backup, modules);
      else { regular(modules, true); fs.rmSync(backup, { recursive: true }); }
    }
    if (fs.existsSync(modules)) regular(modules, true);
    stage = fs.mkdtempSync(path.join(root, '.support-runtime-stage-'));
    fs.writeFileSync(path.join(stage, '.cortex-support-stage.json'), JSON.stringify({ schema: 1, pid: process.pid }), { mode: 0o600 });
    for (const name of ['package.json', 'bun.lock']) fs.copyFileSync(path.join(root, name), path.join(stage, name));
    const args = manager === 'bun' ? ['install', '--production', '--frozen-lockfile'] : ['install', '--omit=dev'];
    // Puppeteer's package install may download a large Chrome-for-Testing build.
    // That browser is not part of the application's required support runtime:
    // WhatsApp repairs/provisions its browser lazily when the user starts it,
    // and the standalone installer separately offers system Chrome. A blocked
    // browser download must therefore not turn an otherwise valid desktop app
    // install into a rollback. Keep Puppeteer's JavaScript package installed,
    // but make the optional browser payload an explicit runtime concern.
    const installEnv = { ...process.env, PUPPETEER_SKIP_DOWNLOAD: 'true' };
    let result = run(manager, args, { cwd: stage, stdio: 'inherit',
      env: installEnv });
    if (manager === 'bun' && !result.error && result.status !== 0) {
      // The bundled bun.lock is written by the release's pinned Bun. A newer Bun
      // can reject it as "changed" under --frozen-lockfile only because its own
      // lockfile format differs (and newer Bun makes --production imply it), so
      // retry against the same lock inside this throwaway stage. The manifest has
      // no devDependencies, so a plain install is the production tree. validateRuntime below still checks the installed tree.
      console.warn('Bun rejected the frozen lockfile (likely a newer lockfile format); retrying without --frozen-lockfile in the staging directory.');
      result = run(manager, ['install'], { cwd: stage, stdio: 'inherit', env: installEnv });
    }
    if (result.error || result.status !== 0) throw new Error(`Support dependencies failed to install (${manager})`);
    regular(path.join(stage, 'node_modules'), true);
    pruneRuntimeAssets(path.join(stage, 'node_modules'));
    validateRuntime(stage, inventory, manifest);
    if (fs.existsSync(modules)) fs.renameSync(modules, backup);
    try { fs.renameSync(path.join(stage, 'node_modules'), modules); }
    catch (error) {
      if (fs.existsSync(backup)) fs.renameSync(backup, modules);
      throw error;
    }
    // Successful activation permits reclaiming obsolete build dependencies.
    if (fs.existsSync(backup)) fs.rmSync(backup, { recursive: true });
    console.log('Support runtime activated; obsolete Node dependencies reclaimed');
  } finally {
    if (stage) fs.rmSync(stage, { recursive: true, force: true });
    fs.unlinkSync(lock);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { installSupportRuntime(process.cwd(), process.argv[2]); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
