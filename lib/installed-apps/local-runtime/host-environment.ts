// What this computer needs before a native Mini App can be prepared, built and
// installed: the pinned Bun and, for Tauri, the pinned Rust toolchain. Checked up front, so the dialog names the missing piece and how to
// get it instead of failing three steps later.

import { execFileSync } from 'node:child_process';
import type { LocalRuntimeKind, LocalRuntimePreflightCheck } from './types';
import { CORTEX_NATIVE_BUN_VERSION } from './package-contract';
import { TAURI_RECIPE } from './tauri';
import { managedWindowsRust } from './windows-rust';

const RUST_TOOLCHAIN = TAURI_RECIPE.rustToolchain;
const CACHE_MS = 60_000;

type Probe = () => string;
const cache = new Map<string, { at: number; value: string | null }>();

function cached(key: string, probe: Probe, accept: (value: string) => boolean = () => true): string | null {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  let value: string | null = null;
  try { value = probe().trim() || null; } catch { value = null; }
  // Only a usable tool is remembered: after the user installs a missing one,
  // Check again must see it at once.
  if (value && accept(value)) cache.set(key, { at: Date.now(), value });
  return value;
}

const options = { encoding: 'utf8' as const, timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] as ['ignore', 'pipe', 'ignore'] };

/** Test seam: verifiers replace the probes so fixtures do not depend on the machine. */
export const hostEnvironmentProbes = {
  bunVersion: (): string | null => cached('bun', () => execFileSync('bun', ['--version'], options), (value) => value === CORTEX_NATIVE_BUN_VERSION),
  rustToolchain: (): string | null => (process.platform === 'win32' ? managedWindowsRust()?.cargo : null)
    ?? cached('rust', () => execFileSync('rustup', ['which', '--toolchain', RUST_TOOLCHAIN, 'cargo'], options)),
};

export function resetHostEnvironmentCache(): void {
  cache.clear();
}

/** Checks about this computer, appended after the source checks. */
export function hostEnvironmentChecks(runtime: LocalRuntimeKind): LocalRuntimePreflightCheck[] {
  const checks: LocalRuntimePreflightCheck[] = [];
  const bun = hostEnvironmentProbes.bunVersion();
  checks.push(bun === CORTEX_NATIVE_BUN_VERSION
    ? { id: 'host-bun', state: 'pass', label: `Bun ${CORTEX_NATIVE_BUN_VERSION}`, detail: `Bun ${bun} is available.` }
    : {
      id: 'host-bun', state: 'fail', label: `Bun ${CORTEX_NATIVE_BUN_VERSION}`,
      detail: `${bun ? `Found Bun ${bun}.` : 'Bun is not installed.'} ${process.platform === 'win32'
        ? `Install Bun ${CORTEX_NATIVE_BUN_VERSION} (https://bun.sh/docs/installation)`
        : `Run: curl -fsSL https://bun.sh/install | bash -s "bun-v${CORTEX_NATIVE_BUN_VERSION}"`} — then press Check again.`,
    });
  if (runtime === 'tauri') {
    const cargo = hostEnvironmentProbes.rustToolchain();
    checks.push(cargo
      ? { id: 'host-rust', state: 'pass', label: `Rust ${RUST_TOOLCHAIN}`, detail: `Pinned Rust toolchain ${RUST_TOOLCHAIN} is installed.` }
      : {
        id: 'host-rust', state: process.platform === 'win32' && process.arch === 'x64' ? 'warning' : 'fail', label: `Rust ${RUST_TOOLCHAIN}`,
        detail: process.platform === 'win32' && process.arch === 'x64'
          ? `Cortex will download and install Rust ${RUST_TOOLCHAIN} in its own data folder during the confirmed dependency step. No manual Rust installation is required.`
          : `Tauri needs Rust ${RUST_TOOLCHAIN}. Run: rustup toolchain install ${RUST_TOOLCHAIN} (get rustup from https://rustup.rs first if it is missing) — then press Check again.`,
      });
  }
  return checks;
}
