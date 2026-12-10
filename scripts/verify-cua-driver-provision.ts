import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { planSharedCuaDriverProvision } from '../lib/cua-driver/provision';
import type { CuaDriverDoctorResult } from '../lib/cua-driver/doctor';
import type { CuaDriverOperationStatus } from '../lib/cua-driver/install-state';

const doctor = (installed: boolean, problem?: string): CuaDriverDoctorResult => ({
  ok: installed && !problem,
  installed,
  receiptValid: installed,
  versionPin: { expected: 'fixture', actual: installed ? 'fixture' : null },
  driverVersion: installed ? '1.0.0' : null,
  platform: { os: process.platform, arch: process.arch, minimumOsSatisfied: true },
  host: null,
  permissions: { accessibility: 'unknown', screenRecording: 'unknown', identity: 'Cortex', model: process.platform === 'darwin' ? 'macos-tcc' : 'none' },
  display: { available: 'unknown', sessionKind: 'unknown' },
  accessibilityStack: 'unknown',
  deliveryModes: [],
  problems: problem ? [{ code: problem, message: problem, remedy: 'fixture' }] : [],
});

const operation = (overrides: Partial<CuaDriverOperationStatus> = {}): CuaDriverOperationStatus => ({
  schemaVersion: 1,
  operationId: null,
  action: null,
  phase: 'idle',
  percent: 0,
  startedAt: null,
  updatedAt: new Date().toISOString(),
  terminal: true,
  bytesDownloaded: 0,
  bytesExpected: 0,
  safeMessage: 'Idle',
  safeErrorCode: null,
  ...overrides,
});

assert.equal(planSharedCuaDriverProvision(doctor(true), operation(), 'startup'), 'ready');
assert.equal(planSharedCuaDriverProvision(doctor(false, 'not_installed'), operation(), 'startup'), 'install');
assert.equal(planSharedCuaDriverProvision(doctor(false, 'install_incomplete'), operation(), 'startup'), 'repair');
assert.equal(planSharedCuaDriverProvision(doctor(false, 'not_installed'), operation({
  operationId: '00000000-0000-4000-8000-000000000000', action: 'install', phase: 'downloading', terminal: false,
}), 'startup'), 'wait');
assert.equal(planSharedCuaDriverProvision(doctor(true), operation({
  operationId: '00000000-0000-4000-8000-000000000000', action: 'uninstall', phase: 'removing', terminal: false,
}), 'session-opt-in'), 'wait');
assert.equal(planSharedCuaDriverProvision(doctor(false, 'not_installed'), operation({
  operationId: '00000000-0000-4000-8000-000000000000', action: 'uninstall', phase: 'complete', percent: 100,
  startedAt: new Date().toISOString(), safeMessage: 'Uninstalled',
}), 'startup'), 'skip');
assert.equal(planSharedCuaDriverProvision(doctor(true), operation({
  operationId: '00000000-0000-4000-8000-000000000000', action: 'uninstall', phase: 'complete', percent: 100,
  startedAt: new Date().toISOString(), safeMessage: 'Uninstalled',
}), 'startup'), 'skip');
assert.equal(planSharedCuaDriverProvision(doctor(false, 'not_installed'), operation({
  operationId: '00000000-0000-4000-8000-000000000000', action: 'install', phase: 'cancelled',
  startedAt: new Date().toISOString(), safeMessage: 'Cancelled',
}), 'startup'), 'skip');
assert.equal(planSharedCuaDriverProvision(doctor(false, 'not_installed'), operation({
  operationId: '00000000-0000-4000-8000-000000000000', action: 'uninstall', phase: 'complete', percent: 100,
  startedAt: new Date().toISOString(), safeMessage: 'Uninstalled',
}), 'session-opt-in'), 'install');

const instrumentation = fs.readFileSync(path.resolve('instrumentation.ts'), 'utf8');
assert.match(instrumentation, /ensureSharedCuaDriverProvisioned\(\{ trigger: 'startup' \}\)/,
  'Electron startup must begin shared CuaDriver provisioning');
assert.match(instrumentation, /ELECTRON_COMPUTER_CONTROL_URL/,
  'web-only Next startup must not download the desktop driver');
assert.match(instrumentation, /CORTEX_MACOS_RELEASE_SMOKE_DIR/,
  'packaged smoke must stay hermetic');

for (const file of [
  'app/api/session/new/route.ts',
  'app/api/session/[slug]/[sessionId]/route.ts',
]) {
  const source = fs.readFileSync(path.resolve(file), 'utf8');
  assert.match(source, /ensureSharedCuaDriverProvisioned\(\{ trigger: 'session-opt-in' \}\)/,
    `${file} must wait for the shared driver before a Computer-enabled turn`);
}

console.log('Shared CuaDriver startup, opt-out and session readiness policy passed.');
