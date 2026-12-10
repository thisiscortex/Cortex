import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DATA_DIR } from '../paths';
import type { CallAssistantDependencyProbe } from './dependencies';

export interface WindowsVbCableState {
  installed: boolean;
  ready: boolean;
  status: 'missing' | 'provisioned' | 'ready' | 'unknown';
}
const UNKNOWN_VBCABLE: WindowsVbCableState = { installed: false, ready: false, status: 'unknown' };

export function readWindowsVbCableState(): WindowsVbCableState {
  if (process.platform !== 'win32') return { installed: false, ready: false, status: 'missing' };
  const script = path.join(DATA_DIR, 'scripts', 'install-local-concierge-windows-call-audio.ps1');
  if (!isRegularFile(script)) return { ...UNKNOWN_VBCABLE };
  const result = spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-ProbeOnly'], {
    encoding: 'utf8', windowsHide: true, timeout: 10_000, maxBuffer: 4_096,
  });
  try {
    const data = JSON.parse(result.stdout);
    if (result.status !== 0 || !['missing', 'provisioned', 'ready'].includes(data?.status)
      || data.installed !== (data.status !== 'missing') || data.ready !== (data.status === 'ready')) return { ...UNKNOWN_VBCABLE };
    return { installed: data.installed, ready: data.ready, status: data.status };
  } catch { return { ...UNKNOWN_VBCABLE }; }
}

function isRegularFile(candidate: string): boolean {
  try {
    const stat = fs.lstatSync(candidate);
    return stat.isFile() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

function isRegularDirectory(candidate: string): boolean {
  try {
    const stat = fs.lstatSync(candidate);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

/** Files corroborate Windows registration; leftover files alone never qualify. */
export function windowsVbCableInstalled(systemRoot: string, registered = false): boolean {
  if (!registered) return false;
  const driversRoot = path.join(systemRoot, 'System32', 'drivers');
  if (['VBCABLE64.sys', 'VBCABLE.sys', 'vbaudio_cable64_win7.sys']
    .some((name) => isRegularFile(path.join(driversRoot, name)))) return true;

  // Pack45's vbMmeCable64_win10.inf uses DIRID 13 (DriverStore), rather
  // than copying its Windows 10/11 driver into System32/drivers.
  const repository = path.join(systemRoot, 'System32', 'DriverStore', 'FileRepository');
  if (!isRegularDirectory(repository)) return false;
  try {
    for (const entry of fs.readdirSync(repository, { withFileTypes: true })) {
      const match = /^vbmmecable64_win10\.inf_(amd64|arm64)_[a-f0-9]{16}$/i.exec(entry.name);
      if (!match || !entry.isDirectory()) continue;
      const root = path.join(repository, entry.name);
      if (!isRegularDirectory(root)) continue;
      const driver = match[1].toLowerCase() === 'arm64'
        ? 'vbaudio_cable64arm_win10.sys'
        : 'vbaudio_cable64_win10.sys';
      if (['vbMmeCable64_win10.inf', 'vbaudio_cable64_win10.cat', driver]
        .every((name) => isRegularFile(path.join(root, name)))) return true;
    }
  } catch {
    // An unavailable inventory must remain missing, never ready.
  }
  return false;
}

export function windowsDependencyProbe(options: {
  systemRoot?: string;
  programFilesRoots?: readonly string[];
  vbCableState?: WindowsVbCableState;
} = {}): Pick<CallAssistantDependencyProbe, 'voiceMeeterInstalled' | 'vbCableInstalled' | 'vbCableStatus'> {
  const programFilesRoots = options.programFilesRoots ?? [
    process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
    process.env.ProgramFiles || 'C:\\Program Files',
  ];
  const state = options.vbCableState ?? readWindowsVbCableState();
  const installed = windowsVbCableInstalled(options.systemRoot ?? process.env.SystemRoot ?? 'C:\\Windows', state.installed);
  return {
    voiceMeeterInstalled: programFilesRoots.some((root) =>
      isRegularFile(path.join(root, 'VB', 'Voicemeeter', 'VoicemeeterRemote64.dll'))),
    vbCableInstalled: installed,
    vbCableStatus: state.status === 'unknown' ? 'unknown' : installed ? state.status : 'missing',
  };
}
