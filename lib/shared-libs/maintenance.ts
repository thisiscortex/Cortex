import fs from 'node:fs';
import path from 'node:path';
import { dedupeRoots } from './dedupe';
import { dataDir, voiceSttRoots } from './paths';
import type { DedupeResult, DedupeRoot } from './types';

/** Where Cortex keeps Python venvs / app runtimes that can hold duplicate native libraries. */
export function defaultDedupeRoots(): DedupeRoot[] {
  const data = dataDir();
  const roots: DedupeRoot[] = [
    ...voiceSttRoots().map((p) => ({ label: 'voice-stt', path: p, kinds: 'all' as const })),
    { label: 'voice-tts-venv', path: path.join(data, 'voice-tts', '.venv'), kinds: 'all' },
    // Third-party app trees: native libraries only (an app may rewrite a weights/db file in place).
    { label: 'apps', path: path.join(data, 'apps'), kinds: 'native' },
    { label: 'appstore', path: path.join(data, 'appstore'), kinds: 'native' },
  ];
  return roots.filter((root) => fs.existsSync(root.path));
}

export function runSharedLibsMaintenance(options: { dryRun?: boolean; roots?: DedupeRoot[]; wait?: boolean } = {}): Promise<DedupeResult> {
  return dedupeRoots(options.roots ?? defaultDedupeRoots(), { dryRun: options.dryRun !== false, wait: options.wait });
}

/** Post-install housekeeping: never throws and never makes an install fail. */
export async function dedupeSharedLibsQuietly(): Promise<DedupeResult | null> {
  if (process.env.CORTEX_SHARED_LIBS_DEDUPE === '0') return null;
  try { return await runSharedLibsMaintenance({ dryRun: false }); } catch { return null; }
}
