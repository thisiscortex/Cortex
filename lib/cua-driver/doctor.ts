import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CUA_DRIVER_ACTIVE_FILE, CUA_DRIVER_INSTALLS_DIR } from '../paths';
import { readBoundedRegularFile, resolveInside } from './fs';
import { readCuaDriverInstallReceipt, type CuaDriverInstallReceipt } from './install-receipt';
import {
  cuaDriverTargetId,
  cuaDriverMinimumOsSatisfied,
  validateCuaDriverRuntimeDescriptor,
  type CuaDriverActiveTarget,
  type CuaDriverRuntimeDescriptor,
  type CuaDriverTargetId,
} from './runtime-manifest';

// This is the read-only slice of Stage A (docs/INTERFACES.md): descriptor +
// doctor read path only. It reports
// installed-ness purely from disk evidence (receipt + active.json pin +
// expected-file existence). It deliberately never invokes `cua-driver doctor`:
// upstream may proxy to or launch a daemon, while Stage A owns no authenticated
// runtime service. Permission/display/accessibility-stack fields therefore stay
// `unknown` until the later Electron service can query the correct CuaDriver
// process identity without turning this polling route into a launcher.

export interface CuaDriverActivePin {
  schemaVersion: 1;
  descriptorId: string;
  targetId: CuaDriverTargetId;
  installRoot: string;
  activatedAt: string;
}

function safeTimestamp(value: unknown): value is string {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)
    && Number.isFinite(Date.parse(value));
}

const TARGET_IDS: readonly CuaDriverTargetId[] = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'win32-x64', 'win32-arm64'];

export function readCuaDriverActivePin(): CuaDriverActivePin | null {
  let value: unknown;
  try {
    const evidence = readBoundedRegularFile(CUA_DRIVER_ACTIVE_FILE, 64 * 1024);
    const source = evidence.bytes.toString('utf8');
    if (!Buffer.from(source, 'utf8').equals(evidence.bytes)) return null;
    value = JSON.parse(source);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  const item = value as Partial<CuaDriverActivePin>;
  const keys = Object.keys(value).sort();
  const expected = ['schemaVersion', 'descriptorId', 'targetId', 'installRoot', 'activatedAt'].sort();
  if (
    keys.length !== expected.length
    || keys.some((key, index) => key !== expected[index])
    || item.schemaVersion !== 1
    || typeof item.descriptorId !== 'string'
    || !TARGET_IDS.includes(item.targetId as CuaDriverTargetId)
    || typeof item.installRoot !== 'string' || !path.isAbsolute(item.installRoot)
    || path.resolve(item.installRoot) !== path.resolve(CUA_DRIVER_INSTALLS_DIR, item.descriptorId)
    || !safeTimestamp(item.activatedAt)
  ) {
    return null;
  }
  return item as CuaDriverActivePin;
}

function expectedFilesPresent(installRoot: string, target: CuaDriverActiveTarget): boolean {
  try {
    const realRoot = fs.realpathSync(path.resolve(installRoot));
    const rootStat = fs.lstatSync(installRoot);
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) return false;
    for (const relative of target.expectedInstalledPaths) {
      const absolute = resolveInside(installRoot, ...relative.split('/'));
      const stat = fs.lstatSync(absolute);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) return false;
      const resolved = fs.realpathSync(absolute);
      if (resolved !== realRoot && !resolved.startsWith(`${realRoot}${path.sep}`)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Cheap installed-ness predicate: receipt valid + active.json pin matches the
 * descriptor + the target's expected files exist. No driver execution. This is
 * the exact check the MCP startup probe (Stage B) reads before advertising the
 * computer_use tool, so it must stay fast and synchronous.
 */
export function isCuaDriverInstalled(descriptor: CuaDriverRuntimeDescriptor): boolean {
  const pin = readCuaDriverActivePin();
  if (!pin || pin.descriptorId !== descriptor.descriptorId) return false;
  const target = descriptor.targets[pin.targetId];
  if (!target || target.status !== 'active') return false;
  const receipt = readCuaDriverInstallReceipt(descriptor.descriptorId);
  if (
    !receipt
    || receipt.descriptorId !== descriptor.descriptorId
    || receipt.productVersion !== descriptor.productVersion
    || receipt.runtimeRevision !== descriptor.runtimeRevision
    || receipt.targetId !== pin.targetId
    || receipt.artifactSha256 !== target.artifact.sha256
    || path.resolve(receipt.installRoot) !== path.resolve(pin.installRoot)
  ) {
    return false;
  }
  return expectedFilesPresent(pin.installRoot, target);
}

export type CuaDriverDoctorProblem = { code: string; message: string; remedy: string };
export type CuaDriverPermissionState = 'unknown' | 'granted' | 'denied';

/**
 * Which consent model the host OS applies to computer use.
 *
 * `macos-tcc` is the only one with anything for a user to grant: Accessibility
 * and Screen Recording, held by Cortex itself since the driver runs as its
 * child. Windows has no equivalent -- a real `check_permissions` call against
 * an installed v0.19.3 driver there returns `{elevated, integrity_level,
 * post_message, uia}`, which describes the process's own privilege rather than
 * a grant the user can give -- so surfacing grant controls would offer buttons
 * that cannot do anything. Callers render permission UI only for `macos-tcc`.
 */
export type CuaDriverPermissionModel = 'macos-tcc' | 'none';

function permissionModelFor(platform: NodeJS.Platform): CuaDriverPermissionModel {
  return platform === 'darwin' ? 'macos-tcc' : 'none';
}

export interface CuaDriverDoctorResult {
  ok: boolean;
  installed: boolean;
  receiptValid: boolean;
  versionPin: { expected: string | null; actual: string | null };
  driverVersion: string | null;
  platform: { os: NodeJS.Platform; arch: string; minimumOsSatisfied: boolean | 'unknown' };
  host: CuaDriverInstallReceipt['driverHost'];
  permissions: {
    accessibility: CuaDriverPermissionState;
    screenRecording: CuaDriverPermissionState;
    identity: 'Cortex';
    model: CuaDriverPermissionModel;
  };
  display: { available: 'unknown'; sessionKind: 'unknown' };
  accessibilityStack: 'unknown';
  deliveryModes: never[];
  problems: CuaDriverDoctorProblem[];
}

export function runCuaDriverDoctor(descriptorJson: unknown): CuaDriverDoctorResult {
  const problems: CuaDriverDoctorProblem[] = [];
  let descriptor: CuaDriverRuntimeDescriptor;
  try {
    descriptor = validateCuaDriverRuntimeDescriptor(descriptorJson);
  } catch {
    return {
      ok: false,
      installed: false,
      receiptValid: false,
      versionPin: { expected: null, actual: null },
      driverVersion: null,
      platform: { os: os.platform(), arch: os.arch(), minimumOsSatisfied: 'unknown' },
      host: null,
      permissions: { accessibility: 'unknown', screenRecording: 'unknown', identity: 'Cortex', model: permissionModelFor(os.platform()) },
      display: { available: 'unknown', sessionKind: 'unknown' },
      accessibilityStack: 'unknown',
      deliveryModes: [],
      problems: [{
        code: 'descriptor_invalid',
        message: 'The cua-driver runtime descriptor failed validation.',
        remedy: 'Reinstall Cortex or contact support; the bundled descriptor is corrupt.',
      }],
    };
  }

  const targetId = cuaDriverTargetId();
  const target = targetId ? descriptor.targets[targetId] : undefined;
  if (!targetId || !target) {
    problems.push({
      code: 'platform_unsupported',
      message: 'Computer use is not available on this platform yet.',
      remedy: 'No action available; this platform is not yet supported.',
    });
  } else if (target.status === 'coming_soon') {
    problems.push({
      code: 'platform_coming_soon',
      message: 'Computer use is not available on this platform yet.',
      remedy: 'No action available; support for this platform is planned.',
    });
  }

  const pin = readCuaDriverActivePin();
  const receipt = readCuaDriverInstallReceipt(descriptor.descriptorId);
  const receiptValid = !!receipt
    && receipt.descriptorId === descriptor.descriptorId
    && receipt.productVersion === descriptor.productVersion
    && receipt.runtimeRevision === descriptor.runtimeRevision;
  if (!receiptValid && targetId && target?.status === 'active') {
    problems.push({
      code: 'not_installed',
      message: 'The computer-use driver is not installed.',
      remedy: 'Cortex will retry automatically; enabling Computer also waits for installation.',
    });
  }

  const installed = targetId && target?.status === 'active'
    ? isCuaDriverInstalled(descriptor)
    : false;
  if (receiptValid && !installed) {
    problems.push({
      code: 'install_incomplete',
      message: 'The computer-use driver installation is incomplete or damaged.',
      remedy: 'Cortex will repair it automatically; enabling Computer also waits for repair.',
    });
  }

  return {
    ok: problems.length === 0,
    installed,
    receiptValid,
    versionPin: {
      expected: descriptor.descriptorId,
      actual: pin?.descriptorId ?? null,
    },
    driverVersion: receiptValid ? receipt!.productVersion : null,
    platform: {
      os: os.platform(),
      arch: os.arch(),
      minimumOsSatisfied: target?.status === 'active'
        ? (cuaDriverMinimumOsSatisfied(target) ?? 'unknown')
        : 'unknown',
    },
    host: receiptValid ? receipt!.driverHost : null,
    permissions: { accessibility: 'unknown', screenRecording: 'unknown', identity: 'Cortex', model: permissionModelFor(os.platform()) },
    display: { available: 'unknown', sessionKind: 'unknown' },
    accessibilityStack: 'unknown',
    deliveryModes: [],
    problems,
  };
}
