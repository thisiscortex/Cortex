import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CUA_DRIVER_BUNDLED_SOURCE_DIR,
  CUA_DRIVER_DOWNLOADS_DIR,
  CUA_DRIVER_INSTALLS_DIR,
  CUA_DRIVER_ROOT,
  CUA_DRIVER_STAGING_DIR,
} from '../paths';
import { ensureManagedCuaDriverDirectory, resolveInside } from './fs';
import { downloadVerifiedCuaDriverArtifact } from './download';
import { acquireDirLease, type DirLease } from '../appstore/archive-lease';
import { scheduleArchiveSweepOnce } from '../appstore/archive-sweeper';
import { extractVerifiedCuaDriverArchive } from './archive';
import { runCuaDriverProcess, CuaDriverProcessError } from './process';
import {
  validateCuaDriverRuntimeDescriptor,
  selectCuaDriverActiveTarget,
  assertCuaDriverMinimumOs,
  type CuaDriverActiveTarget,
  type CuaDriverRuntimeDescriptor,
} from './runtime-manifest';
import { writeCuaDriverInstallReceipt, removeCuaDriverInstallReceipt } from './install-receipt';
import {
  beginCuaDriverOperation,
  updateCuaDriverOperation,
  finishCuaDriverOperation,
  abandonCuaDriverOperationBeforeWork,
  readCuaDriverOperationStatus,
  writeCuaDriverActivePin,
  clearCuaDriverActivePin,
  type CuaDriverOperationStatus,
} from './install-state';
import { readCuaDriverActivePin, isCuaDriverInstalled } from './doctor';

// Orchestrates install/repair/uninstall/cancel (Stage A; docs/INTERFACES.md).
// Guard order: platform
// supported -> disk space -> download+verify -> extract to staging ->
// macOS codesign+quarantine clear -> probe -> atomic promote -> receipt ->
// active.json pin.

export class CuaDriverInstallerError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'CuaDriverInstallerError';
  }
}

function installerError(message: string, code: string): never {
  throw new CuaDriverInstallerError(message, code);
}

let activeAbortController: AbortController | null = null;
let activeOperationId: string | null = null;

function loadDescriptor(): CuaDriverRuntimeDescriptor {
  const descriptorPath = resolveInside(CUA_DRIVER_BUNDLED_SOURCE_DIR, 'runtime-descriptor.json');
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(descriptorPath, 'utf8'));
  } catch {
    return installerError('The bundled cua-driver runtime descriptor is unreadable.', 'descriptor_unreadable');
  }
  try {
    return validateCuaDriverRuntimeDescriptor(raw);
  } catch {
    return installerError('The bundled cua-driver runtime descriptor is invalid.', 'descriptor_invalid');
  }
}

function assertDiskSpace(target: CuaDriverActiveTarget): void {
  try {
    let probePath = path.resolve(CUA_DRIVER_ROOT);
    while (!fs.existsSync(probePath)) {
      const parent = path.dirname(probePath);
      if (parent === probePath) break;
      probePath = parent;
    }
    const stat = fs.statfsSync(probePath);
    const availableBytes = stat.bavail * stat.bsize;
    const required = target.estimatedDownloadBytes + target.estimatedInstalledBytes;
    if (availableBytes < required) {
      installerError('Not enough free disk space to install the computer-use driver.', 'insufficient_disk_space');
    }
  } catch (error) {
    if (error instanceof CuaDriverInstallerError) throw error;
    // statfs is best-effort evidence; a platform without it should not block install.
  }
}

async function verifyMacOsHostIdentity(installedAppPath: string, target: CuaDriverActiveTarget): Promise<void> {
  if (process.platform !== 'darwin' || !target.driverHost) return;
  let result;
  try {
    result = await runCuaDriverProcess({
      executable: '/usr/bin/codesign',
      args: ['-dv', installedAppPath],
      cwd: os.tmpdir(),
      timeoutMs: 10_000,
      acceptedExitCodes: [0],
    });
  } catch (error) {
    if (error instanceof CuaDriverProcessError) {
      return installerError('The downloaded computer-use driver failed code-signature verification.', 'codesign_verification_failed');
    }
    throw error;
  }
  // codesign -dv writes its human-readable summary to stderr, not stdout.
  const output = `${result.stdout}\n${result.stderr}`;
  const identifierMatch = /^Identifier=(.+)$/m.exec(output);
  const teamMatch = /^TeamIdentifier=(.+)$/m.exec(output);
  if (
    !identifierMatch
    || !teamMatch
    || identifierMatch[1].trim() !== target.driverHost.bundleIdentifier
    || teamMatch[1].trim() !== target.driverHost.teamIdentifier
  ) {
    return installerError('The downloaded computer-use driver has an unexpected code signature.', 'codesign_identity_mismatch');
  }
}

async function clearMacOsQuarantine(installedRoot: string): Promise<void> {
  if (process.platform !== 'darwin') return;
  try {
    await runCuaDriverProcess({
      executable: '/usr/bin/xattr',
      args: ['-rd', 'com.apple.quarantine', installedRoot],
      cwd: os.tmpdir(),
      timeoutMs: 10_000,
      // xattr -d exits nonzero if the attribute was already absent; that is not a failure.
      acceptedExitCodes: [0, 1],
    });
  } catch (error) {
    if (error instanceof CuaDriverProcessError) {
      return installerError('The computer-use driver could not be prepared for launch.', 'quarantine_clear_failed');
    }
    throw error;
  }
}

async function runProbe(installedRoot: string, target: CuaDriverActiveTarget): Promise<string> {
  const executable = resolveInside(installedRoot, ...target.probe.relativeExecutable.split('/'));
  try {
    const result = await runCuaDriverProcess({
      executable,
      args: [...target.probe.args],
      cwd: installedRoot,
      timeoutMs: target.probe.timeoutMs,
      acceptedExitCodes: [0],
    });
    return result.stdout.trim();
  } catch (error) {
    if (error instanceof CuaDriverProcessError) {
      return installerError('The computer-use driver failed its post-install check.', 'probe_failed');
    }
    throw error;
  }
}

async function performInstall(
  action: 'install' | 'repair',
  status: CuaDriverOperationStatus,
): Promise<void> {
  const operationId = status.operationId!;
  const signal = activeAbortController!.signal;
  const descriptor = loadDescriptor();
  const selected = selectCuaDriverActiveTarget(descriptor);
  if (!selected) {
    finishCuaDriverOperation(operationId, {
      outcome: 'failed',
      safeMessage: 'Computer use is not available on this platform.',
      safeErrorCode: 'platform_unsupported',
    });
    return;
  }
  const { target } = selected;
  const installRoot = path.resolve(CUA_DRIVER_INSTALLS_DIR, descriptor.descriptorId);
  // path.join: path.resolve() on a template makes Next's file tracer glob the build checkout.
  const backupRoot = path.join(CUA_DRIVER_INSTALLS_DIR, `.${descriptor.descriptorId}.backup-${operationId}`);
  let previousInstallBackedUp = false;
  let stagedInstallPromoted = false;
  let downloadLease: DirLease | null = null;

  try {
    assertCuaDriverMinimumOs(target);
    assertDiskSpace(target);

    updateCuaDriverOperation(operationId, { phase: 'downloading', percent: 5, safeMessage: 'Downloading' });
    ensureManagedCuaDriverDirectory(CUA_DRIVER_ROOT, CUA_DRIVER_DOWNLOADS_DIR);
    scheduleArchiveSweepOnce();
    downloadLease = await acquireDirLease(CUA_DRIVER_DOWNLOADS_DIR);
    const downloaded = await downloadVerifiedCuaDriverArtifact(target.artifact, {
      downloadsRoot: CUA_DRIVER_DOWNLOADS_DIR,
      signal,
      onProgress: (progress) => {
        try {
          updateCuaDriverOperation(operationId, {
            phase: 'downloading',
            percent: Math.min(50, 5 + Math.floor((progress.bytesDownloaded / Math.max(1, progress.bytesExpected)) * 45)),
            bytesDownloaded: progress.bytesDownloaded,
            bytesExpected: progress.bytesExpected,
            safeMessage: 'Downloading',
          });
        } catch { /* best effort progress; operation may have moved on */ }
      },
    });

    updateCuaDriverOperation(operationId, { phase: 'extracting', percent: 55, safeMessage: 'Extracting' });
    ensureManagedCuaDriverDirectory(CUA_DRIVER_ROOT, CUA_DRIVER_STAGING_DIR);
    const stagingOpRoot = resolveInside(CUA_DRIVER_STAGING_DIR, operationId);
    // stagingOut is the future install root; the artifact extracts under its
    // own installRelativePath within it (e.g. stagingOut/driver/...), matching
    // how expectedInstalledPaths/probe paths are declared in the descriptor.
    const stagingOut = resolveInside(stagingOpRoot, 'out');
    const artifactDestination = resolveInside(stagingOut, ...target.artifact.installRelativePath.split('/'));
    ensureManagedCuaDriverDirectory(CUA_DRIVER_ROOT, artifactDestination);
    await extractVerifiedCuaDriverArchive({
      artifact: target.artifact,
      archivePath: downloaded.filePath,
      stagingRoot: CUA_DRIVER_STAGING_DIR,
      destination: artifactDestination,
      signal,
    });

    updateCuaDriverOperation(operationId, { phase: 'verifying_host', percent: 70, safeMessage: 'Verifying' });
    if (process.platform === 'darwin' && target.driverHost) {
      const appPath = resolveInside(artifactDestination, 'CuaDriver.app');
      await verifyMacOsHostIdentity(appPath, target);
    }
    await clearMacOsQuarantine(stagingOut);

    updateCuaDriverOperation(operationId, { phase: 'probing', percent: 80, safeMessage: 'Checking the driver responds' });
    await runProbe(stagingOut, target);

    updateCuaDriverOperation(operationId, { phase: 'activating', percent: 90, safeMessage: 'Finishing installation' });
    ensureManagedCuaDriverDirectory(CUA_DRIVER_ROOT, CUA_DRIVER_INSTALLS_DIR);
    try {
      const existing = fs.lstatSync(installRoot);
      if (!existing.isDirectory() || existing.isSymbolicLink()) {
        installerError('The existing computer-use driver install is unsafe.', 'unsafe_existing_install');
      }
      fs.renameSync(installRoot, backupRoot);
      previousInstallBackedUp = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    fs.renameSync(stagingOut, installRoot);
    stagedInstallPromoted = true;
    fs.rmSync(stagingOpRoot, { recursive: true, force: true });

    writeCuaDriverInstallReceipt({
      schemaVersion: 1,
      product: 'cua-driver',
      descriptorId: descriptor.descriptorId,
      productVersion: descriptor.productVersion,
      runtimeRevision: descriptor.runtimeRevision,
      targetId: selected.id,
      artifactSha256: target.artifact.sha256,
      installRoot,
      driverHost: target.driverHost,
      installedAt: new Date().toISOString(),
    });
    writeCuaDriverActivePin({
      schemaVersion: 1,
      descriptorId: descriptor.descriptorId,
      targetId: selected.id,
      installRoot,
      activatedAt: new Date().toISOString(),
    });

    if (!isCuaDriverInstalled(descriptor)) {
      installerError(
        'The computer-use driver installation could not be verified after completion.',
        'post_install_verification_failed',
      );
    }

    if (previousInstallBackedUp) fs.rmSync(backupRoot, { recursive: true, force: true });

    // Installed and verified: the archive has nothing left to do. (A failed
    // install skips this, so the verified download is reused by the retry.)
    downloadLease.discard([downloaded.filePath]);

    finishCuaDriverOperation(operationId, {
      outcome: 'complete',
      safeMessage: action === 'repair' ? 'Repair complete' : 'Installed',
    });
  } catch (error) {
    let code = error instanceof CuaDriverInstallerError || error instanceof CuaDriverProcessError
      ? error.code
      : (error as { code?: string }).code || 'install_failed';
    try {
      if (stagedInstallPromoted) fs.rmSync(installRoot, { recursive: true, force: true });
      if (previousInstallBackedUp) {
        fs.renameSync(backupRoot, installRoot);
      } else if (stagedInstallPromoted) {
        clearCuaDriverActivePin();
        removeCuaDriverInstallReceipt(descriptor.descriptorId);
      }
    } catch {
      code = 'activation_rollback_failed';
    }
    const cancelled = signal.aborted;
    finishCuaDriverOperation(operationId, {
      outcome: cancelled ? 'cancelled' : 'failed',
      safeMessage: cancelled ? 'Installation cancelled' : 'Installation failed',
      safeErrorCode: cancelled ? 'operation_cancelled' : code,
    });
  } finally {
    downloadLease?.release();
    try {
      const stagingOpRoot = resolveInside(CUA_DRIVER_STAGING_DIR, operationId);
      fs.rmSync(stagingOpRoot, { recursive: true, force: true });
    } catch { /* best effort cleanup */ }
    if (activeOperationId === operationId) {
      activeOperationId = null;
      activeAbortController = null;
    }
  }
}

export function startCuaDriverInstall(): CuaDriverOperationStatus {
  if (activeOperationId) {
    installerError('Another cua-driver operation is already running.', 'operation_in_progress');
  }
  const status = beginCuaDriverOperation('install');
  activeOperationId = status.operationId;
  activeAbortController = new AbortController();
  void performInstall('install', status).catch(() => {
    if (status.operationId) {
      try { abandonCuaDriverOperationBeforeWork(status.operationId, 'install_failed'); } catch { /* already settled */ }
    }
  });
  return status;
}

export function runCuaDriverRepair(): CuaDriverOperationStatus {
  if (activeOperationId) {
    installerError('Another cua-driver operation is already running.', 'operation_in_progress');
  }
  const status = beginCuaDriverOperation('repair');
  activeOperationId = status.operationId;
  activeAbortController = new AbortController();
  void performInstall('repair', status).catch(() => {
    if (status.operationId) {
      try { abandonCuaDriverOperationBeforeWork(status.operationId, 'repair_failed'); } catch { /* already settled */ }
    }
  });
  return status;
}

export function runCuaDriverUninstall(): CuaDriverOperationStatus {
  if (activeOperationId) {
    installerError('Another cua-driver operation is already running.', 'operation_in_progress');
  }
  const status = beginCuaDriverOperation('uninstall');
  const operationId = status.operationId!;
  activeOperationId = operationId;
  activeAbortController = new AbortController();
  void (async () => {
    try {
      updateCuaDriverOperation(operationId, { phase: 'removing', percent: 20, safeMessage: 'Removing' });
      const descriptor = loadDescriptor();
      const pin = readCuaDriverActivePin();
      clearCuaDriverActivePin();
      const descriptorId = pin?.descriptorId ?? descriptor.descriptorId;
      const expected = path.resolve(CUA_DRIVER_INSTALLS_DIR, descriptorId);
      try {
        const stat = fs.lstatSync(expected);
        if (!stat.isDirectory() || stat.isSymbolicLink()) {
          installerError('The existing computer-use driver install is unsafe.', 'unsafe_existing_install');
        }
        fs.rmSync(expected, { recursive: true, force: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      removeCuaDriverInstallReceipt(descriptorId);
      finishCuaDriverOperation(operationId, { outcome: 'complete', safeMessage: 'Uninstalled' });
    } catch {
      finishCuaDriverOperation(operationId, {
        outcome: 'failed',
        safeMessage: 'Uninstall failed',
        safeErrorCode: 'uninstall_failed',
      });
    } finally {
      if (activeOperationId === operationId) {
        activeOperationId = null;
        activeAbortController = null;
      }
    }
  })();
  return status;
}

export function getCuaDriverInstallerStatus(): CuaDriverOperationStatus {
  return readCuaDriverOperationStatus();
}

export function cancelCuaDriverOperation(): CuaDriverOperationStatus {
  if (activeAbortController) activeAbortController.abort();
  return readCuaDriverOperationStatus();
}

export { loadDescriptor as loadCuaDriverDescriptor };
