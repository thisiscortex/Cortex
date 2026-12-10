import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hostEnvironmentChecks, hostEnvironmentProbes } from './host-environment';
import { windowsRustEnvironment, windowsRustStatus } from './windows-rust';

function onHost<T>(platform: string, run: () => T): T {
  const platformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')!;
  const archDescriptor = Object.getOwnPropertyDescriptor(process, 'arch')!;
  Object.defineProperty(process, 'platform', { value: platform });
  Object.defineProperty(process, 'arch', { value: 'x64' });
  const probes = { ...hostEnvironmentProbes };
  try { return run(); } finally {
    Object.assign(hostEnvironmentProbes, probes);
    Object.defineProperty(process, 'platform', platformDescriptor);
    Object.defineProperty(process, 'arch', archDescriptor);
  }
}

test('Windows missing Rust is provisioned after consent rather than a manual-install blocker', () => onHost('win32', () => {
  hostEnvironmentProbes.bunVersion = () => '1.3.14';
  hostEnvironmentProbes.rustToolchain = () => null;
  const rust = hostEnvironmentChecks('tauri').find(check => check.id === 'host-rust')!;
  assert.equal(rust.state, 'warning');
  assert.match(rust.detail, /Cortex will download and install Rust 1\.92\.0/);
  assert.doesNotMatch(rust.detail, /Run:|rustup\.rs/);
}));

test('the existing macOS missing-Rust behavior is preserved', () => onHost('darwin', () => {
  hostEnvironmentProbes.bunVersion = () => '1.3.14';
  hostEnvironmentProbes.rustToolchain = () => null;
  const rust = hostEnvironmentChecks('tauri').find(check => check.id === 'host-rust')!;
  assert.equal(rust.state, 'fail');
  assert.match(rust.detail, /Run: rustup toolchain install 1\.92\.0/);
}));

test('installer children receive toolchain homes without host credentials', () => {
  const previous = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = 'fixture-host-secret';
  try {
    const env = windowsRustEnvironment();
    assert.equal(env.GITHUB_TOKEN, undefined);
    assert.equal(env.CODEX_HOME, undefined);
    assert.equal(env.ELECTRON_INSTALLED_APP_TOKEN, undefined);
    assert.equal(env.RUSTUP_TOOLCHAIN, '1.92.0');
    assert.match(env.CARGO_HOME!, /rust-windows-x64[\\/]cargo$/);
    assert.match(env.RUSTUP_HOME!, /rust-windows-x64[\\/]rustup$/);
  } finally {
    if (previous === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = previous;
  }
});

test('public setup logs omit wrapped PATH advice and redact absolute diagnostic paths', () => onHost('win32', () => {
  const previous = globalThis.__cortexWindowsRust;
  globalThis.__cortexWindowsRust = {
    promise: Promise.resolve(),
    status: { phase: 'installing', version: '1.92.0', downloadedBytes: 0, totalBytes: null, lines: [
      'info: installing component rustc',
      'To get started you need C:\\Users\\private-user\\AppData\\Local',
      '\\private-profile\\cargo\\bin in your PATH',
      'error: cannot write C:\\Users\\private-user\\compiler',
    ] },
  };
  try {
    assert.deepEqual(windowsRustStatus().lines, [
      'info: installing component rustc', 'error: cannot write <path>',
    ]);
  } finally { globalThis.__cortexWindowsRust = previous; }
}));
