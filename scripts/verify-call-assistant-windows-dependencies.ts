import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { windowsDependencyProbe, type WindowsVbCableState } from '../lib/call-assistant/windows-dependencies';
import { planCallAssistantDependencies } from '../lib/call-assistant/dependencies';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-call-assistant-dependencies-'));
assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
const programFiles = path.join(root, 'Program Files');
let vbCableState: WindowsVbCableState = { installed: true, ready: true, status: 'ready' };
const probe = () => windowsDependencyProbe({ systemRoot: root, programFilesRoots: [programFiles], vbCableState });
function writeFile(candidate: string) {
  fs.mkdirSync(path.dirname(candidate), { recursive: true });
  fs.writeFileSync(candidate, 'fixture');
}
function packageFiles(directory: string, architecture: 'amd64' | 'arm64') {
  const driver = architecture === 'amd64' ? 'vbaudio_cable64_win10.sys' : 'vbaudio_cable64arm_win10.sys';
  for (const name of ['vbMmeCable64_win10.inf', 'vbaudio_cable64_win10.cat', driver]) {
    writeFile(path.join(directory, name));
  }
  return path.join(directory, driver);
}

try {
  assert.deepEqual(probe(), { voiceMeeterInstalled: false, vbCableInstalled: false, vbCableStatus: 'missing' });
  writeFile(path.join(programFiles, 'VB', 'Voicemeeter', 'VoicemeeterRemote64.dll'));
  assert.equal(probe().voiceMeeterInstalled, true);
  for (const name of ['VBCABLE64.sys', 'VBCABLE.sys', 'vbaudio_cable64_win7.sys']) {
    const driver = path.join(root, 'System32', 'drivers', name);
    writeFile(driver);
    vbCableState = { installed: false, ready: false, status: 'missing' };
    assert.equal(probe().vbCableInstalled, false, 'a leftover signed legacy file without a registered device is not installed');
    vbCableState = { installed: true, ready: true, status: 'ready' };
    assert.equal(probe().vbCableInstalled, true, `legacy ${name}`);
    fs.unlinkSync(driver);
  }

  const repository = path.join(root, 'System32', 'DriverStore', 'FileRepository');
  const unrelated = path.join(repository, 'vbmmecablea64_win10.inf_amd64_0123456789abcdef');
  packageFiles(unrelated, 'amd64');
  assert.equal(probe().vbCableInstalled, false, 'another VB-Audio product is not VB-CABLE');
  for (const architecture of ['amd64', 'arm64'] as const) {
    const directory = path.join(repository, `vbmmecable64_win10.inf_${architecture}_0123456789abcdef`);
    const driver = packageFiles(directory, architecture);
    vbCableState = { installed: false, ready: false, status: 'missing' };
    assert.equal(probe().vbCableInstalled, false, 'a staged DriverStore package without a device is not installed');
    vbCableState = { installed: true, ready: false, status: 'provisioned' };
    assert.equal(probe().vbCableStatus, 'provisioned');
    vbCableState = { installed: true, ready: true, status: 'ready' };
    assert.equal(probe().vbCableInstalled, true, `Pack45 ${architecture} DriverStore layout`);
    fs.unlinkSync(driver);
    assert.equal(probe().vbCableInstalled, false, 'INF/catalog without driver is incomplete');
    writeFile(driver);
    fs.unlinkSync(path.join(directory, 'vbaudio_cable64_win10.cat'));
    assert.equal(probe().vbCableInstalled, false, 'driver without catalog is incomplete');
    writeFile(path.join(directory, 'vbaudio_cable64_win10.cat'));
    fs.unlinkSync(path.join(directory, 'vbMmeCable64_win10.inf'));
    assert.equal(probe().vbCableInstalled, false, 'driver without INF is incomplete');
    fs.unlinkSync(driver);
  }
  const linkedPackage = path.join(repository, 'vbmmecable64_win10.inf_amd64_fedcba9876543210');
  fs.symlinkSync(unrelated, linkedPackage, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(probe().vbCableInstalled, false, 'linked package directories are rejected');
  fs.unlinkSync(linkedPackage);
  vbCableState = { installed: false, ready: false, status: 'unknown' };
  const unknown = planCallAssistantDependencies({ platform: 'win32', audioInventory: '', homebrewPath: null, switchAudioSourcePath: null, ...probe() });
  assert.equal(unknown.ready, false);
  assert.equal(unknown.install.includes('vb-cable'), false, 'a failed Windows query must not trigger automatic reinstall');
  assert.equal(unknown.blocked[0]?.id, 'vb-cable');
  const provisioned = planCallAssistantDependencies({ platform: 'win32', audioInventory: '', homebrewPath: null, switchAudioSourcePath: null, voiceMeeterInstalled: true, vbCableInstalled: true, vbCableStatus: 'provisioned' });
  assert.deepEqual(provisioned.install, []);
  assert.match(provisioned.dependencies[1].detail, /not running normally/);
  console.log('ok Windows VB-CABLE legacy/DriverStore inventory, incomplete packages and unrelated/linked directories');

  if (process.platform === 'win32') {
    const result = spawnSync('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', path.join(process.cwd(), 'scripts', 'verify-call-assistant-windows-dependencies.ps1'),
    ], { encoding: 'utf8', windowsHide: true, timeout: 30_000 });
    assert.equal(result.status, 0, `${result.error || ''}\n${result.stdout}\n${result.stderr}`);
    assert.match(result.stdout, /PASS: PowerShell installer syntax/);
    process.stdout.write(result.stdout);
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
