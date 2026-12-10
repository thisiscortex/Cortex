#!/usr/bin/env bun
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Networked, current-platform acceptance test. Keep separate from the
// hermetic verifier so ordinary CI never downloads or launches native code.
const stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cua-driver-live-'));
process.env.CORTEX_DATA_DIR = path.join(stateRoot, 'data');
process.env.CORTEX_CUA_DRIVER_ROOT = path.join(stateRoot, 'cua-driver');

async function main(): Promise<void> {
  const installer = await import('../lib/cua-driver/installer');
  const { runCuaDriverDoctor } = await import('../lib/cua-driver/doctor');
  const descriptorJson = JSON.parse(fs.readFileSync(
    path.join(process.cwd(), 'addons', 'cua-driver', 'runtime-descriptor.json'),
    'utf8',
  ));

  const waitForTerminal = async () => {
    for (;;) {
      const status = installer.getCuaDriverInstallerStatus();
      process.stdout.write(`phase=${status.phase} percent=${status.percent} code=${status.safeErrorCode || 'none'}\n`);
      if (status.terminal) return status;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  };

  installer.startCuaDriverInstall();
  const installed = await waitForTerminal();
  if (installed.phase !== 'complete') throw new Error(`live install failed: ${installed.safeErrorCode}`);

  const doctor = runCuaDriverDoctor(descriptorJson);
  if (!doctor.ok || !doctor.installed || !doctor.receiptValid) {
    throw new Error(`live doctor rejected install: ${doctor.problems.map((item) => item.code).join(',')}`);
  }
  process.stdout.write(`doctor=ready version=${doctor.driverVersion} minimumOs=${doctor.platform.minimumOsSatisfied}\n`);
  installer.runCuaDriverRepair();
  const repaired = await waitForTerminal();
  if (repaired.phase !== 'complete') throw new Error(`live repair failed: ${repaired.safeErrorCode}`);
  const repairedDoctor = runCuaDriverDoctor(descriptorJson);
  if (!repairedDoctor.ok || !repairedDoctor.installed) throw new Error('live doctor rejected repaired install');
  process.stdout.write('repair=ready\n');

  installer.runCuaDriverUninstall();
  const uninstalled = await waitForTerminal();
  if (uninstalled.phase !== 'complete') throw new Error(`live uninstall failed: ${uninstalled.safeErrorCode}`);
  const finalDoctor = runCuaDriverDoctor(descriptorJson);
  if (finalDoctor.installed) throw new Error('live uninstall left installed evidence');
  process.stdout.write('cua-driver live install/doctor/uninstall PASS\n');
}

try {
  await main();
} finally {
  fs.rmSync(stateRoot, { recursive: true, force: true });
}
