import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { installLogFile } from '../install-log';
import { CALL_ASSISTANT_RUN_DIR } from './install-state';
import {
  NO_WINDOWS_CALL_AUDIO_REBOOT,
  WINDOWS_CALL_AUDIO_REBOOT_MESSAGE,
  type WindowsCallAudioRebootStatus,
} from './windows-reboot-contract';

export const WINDOWS_CALL_AUDIO_REBOOT_FILE = path.join(CALL_ASSISTANT_RUN_DIR, 'windows-reboot.json');
const BOOT_PROBE = "$ErrorActionPreference='Stop'; $boot=(Get-CimInstance -ClassName Win32_OperatingSystem).LastBootUpTime; if (!$boot) { throw 'Windows boot time unavailable' }; [Console]::WriteLine($boot.ToUniversalTime().ToString('o'))";
interface RebootReceipt { version: 1; bootAtSetup: string | null; recordedAt: string }
let cachedBoot: { value: string | null; checkedAt: number } | null = null;

function bootTime(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

/** Read-only OS boot identity. An app restart, sleep or Fast Startup is not a new boot. */
export function readWindowsBootTime(options: { fresh?: boolean } = {}): string | null {
  if (process.platform !== 'win32') return null;
  if (!options.fresh && cachedBoot && (cachedBoot.value || Date.now() - cachedBoot.checkedAt < 5_000)) {
    return cachedBoot.value;
  }
  const result = spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', BOOT_PROBE], {
    encoding: 'utf8', timeout: 5_000, maxBuffer: 4_096, windowsHide: true,
  });
  const value = result.status === 0 ? bootTime(result.stdout.trim()) : null;
  cachedBoot = { value, checkedAt: Date.now() };
  return value;
}

function readReceipt(file: string): RebootReceipt | null {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4_096) return null;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const recordedAt = bootTime(raw?.recordedAt);
    const bootAtSetup = raw?.bootAtSetup === null ? null : bootTime(raw?.bootAtSetup);
    if (raw?.version !== 1 || !recordedAt || (raw?.bootAtSetup !== null && !bootAtSetup)) return null;
    return { version: 1, recordedAt, bootAtSetup };
  } catch { return null; }
}

/** Previous releases have a bounded, exact successful-install audit entry instead of a receipt. */
function legacyReceipt(file: string): RebootReceipt | null {
  let fd: number | undefined;
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) return null;
    fd = fs.openSync(file, 'r');
    const size = Math.min(stat.size, 65_536);
    const buffer = Buffer.alloc(size);
    fs.readSync(fd, buffer, 0, size, stat.size - size);
    for (const line of buffer.toString('utf8').split(/\r?\n/).reverse()) {
      const match = /^\[([^\]]+)\] \[install\] succeeded$/.exec(line);
      const recordedAt = match ? bootTime(match[1]) : null;
      if (recordedAt) return { version: 1, bootAtSetup: null, recordedAt };
    }
  } catch { /* No trustworthy previous setup record. */ }
  finally { if (fd !== undefined) fs.closeSync(fd); }
  return null;
}

export function recordWindowsCallAudioSetup(options: {
  bootAtSetup: string | null;
  force?: boolean;
  file?: string;
  legacyLog?: string;
  now?: number;
}): void {
  const file = options.file ?? WINDOWS_CALL_AUDIO_REBOOT_FILE;
  if (!options.force && (readReceipt(file) || legacyReceipt(options.legacyLog ?? installLogFile('call-assistant')))) return;
  const receipt: RebootReceipt = {
    version: 1,
    bootAtSetup: bootTime(options.bootAtSetup),
    recordedAt: new Date(options.now ?? Date.now()).toISOString(),
  };
  const directory = path.dirname(file);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temporary = path.join(directory, `.windows-reboot-${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(receipt)}\n`, { mode: 0o600, flag: 'wx' });
    fs.renameSync(temporary, file);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

/** Durable evidence that the reviewed Windows setup completed in this or an older release. */
export function windowsCallAudioSetupRecorded(options: {
  file?: string;
  legacyLog?: string;
} = {}): boolean {
  const file = options.file ?? WINDOWS_CALL_AUDIO_REBOOT_FILE;
  const receipt = readReceipt(file);
  if (receipt) return true;
  try {
    fs.lstatSync(file);
    return false;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return false;
  }
  return legacyReceipt(options.legacyLog ?? installLogFile('call-assistant')) !== null;
}

export function getWindowsCallAudioRebootStatus(options: {
  installed: boolean;
  platform?: NodeJS.Platform;
  fresh?: boolean;
  currentBoot?: string | null;
  file?: string;
  legacyLog?: string;
}): WindowsCallAudioRebootStatus {
  if ((options.platform ?? process.platform) !== 'win32' || !options.installed) return { ...NO_WINDOWS_CALL_AUDIO_REBOOT };
  const file = options.file ?? WINDOWS_CALL_AUDIO_REBOOT_FILE;
  // An invalid receipt is not silently replaced with older, potentially stale evidence.
  let receipt = readReceipt(file);
  if (!receipt) {
    try { fs.lstatSync(file); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        receipt = legacyReceipt(options.legacyLog ?? installLogFile('call-assistant'));
      }
    }
  }
  const currentBoot = Object.hasOwn(options, 'currentBoot')
    ? bootTime(options.currentBoot) : readWindowsBootTime({ fresh: options.fresh });
  if (!receipt || !currentBoot) {
    return {
      status: 'unknown', required: true,
      message: `${WINDOWS_CALL_AUDIO_REBOOT_MESSAGE} Cortex could not verify a full Windows reboot for this setup.`,
    };
  }
  const changed = receipt.bootAtSetup ? currentBoot !== receipt.bootAtSetup : true;
  if (changed && Date.parse(currentBoot) > Date.parse(receipt.recordedAt)) {
    return { status: 'verified', required: false, message: 'Windows reboot confirmed. Windows has restarted since Call Assistant audio setup.' };
  }
  return { status: 'pending', required: true, message: WINDOWS_CALL_AUDIO_REBOOT_MESSAGE };
}
