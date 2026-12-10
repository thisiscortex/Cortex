import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * One-time cleanup of voice leftovers on machines that ran an earlier Qwen3-TTS
 * build (July installer, or the short-lived Qwen gate), plus the duplicate
 * Pocket weights an older release bundled under `scripts/voice-assets/`.
 *
 * Pure of app state: it takes the data directory and the ledger path, returns
 * the full plan, and only touches the disk when `dryRun` is false. Idempotent:
 * a second run finds nothing. Deletions are limited to Cortex-private paths
 * named below; a shared Hugging Face hub cache copy of Qwen3-TTS (Voicebox and
 * other apps may use it) is never touched - it is only reported.
 */

export type MigrationActionKind =
  | 'remove-dir' | 'remove-file' | 'ledger-release' | 'remove-duplicate' | 'keep-shared-cache' | 'keep-different' | 'keep-no-canonical';

export interface MigrationAction {
  kind: MigrationActionKind;
  target: string;
  bytes: number;
  reason: string;
  /** True once the change is on disk (always false in a dry run). */
  applied: boolean;
}

export interface MigrationReport {
  dryRun: boolean;
  dataDir: string;
  actions: MigrationAction[];
  /** Every item was either removed or is final, so a marker may record "done". */
  complete: boolean;
  freedBytes: number;
}

export const QWEN_CLAIM_KEY = 'hf:Qwen/Qwen3-TTS-12Hz-0.6B-Base';
const QWEN_PROFILE_FORMAT = 'cortex-qwen3-tts-voice-prompt-v1';
const POCKET_FILES = ['model.safetensors', 'tokenizer.model'] as const;
const MARKER = '.legacy-voice-migrated-v1';

export function defaultDataDir(): string { return path.join(os.homedir(), '.cortex-ai-sessions-w3i'); }

function sizeOf(target: string): number {
  let total = 0;
  const walk = (current: string): void => {
    let stat: fs.Stats;
    try { stat = fs.lstatSync(current); } catch { return; }
    if (stat.isDirectory()) { for (const name of fs.readdirSync(current)) walk(path.join(current, name)); } else total += stat.size;
  };
  walk(target);
  return total;
}

function sha256File(file: string): string | null {
  try {
    const hash = crypto.createHash('sha256');
    const fd = fs.openSync(file, 'r');
    try {
      const buffer = Buffer.allocUnsafe(1024 * 1024);
      let read: number;
      while ((read = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, read));
    } finally { fs.closeSync(fd); }
    return hash.digest('hex');
  } catch { return null; }
}

function readJson(file: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}

function exists(target: string): boolean {
  try { fs.lstatSync(target); return true; } catch { return false; }
}

function pidAlive(pid: unknown): boolean {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}

export function migrateLegacyVoice(options: { dataDir?: string; ledgerPath?: string; dryRun?: boolean; hubDir?: string } = {}): MigrationReport {
  const dataDir = options.dataDir ?? defaultDataDir();
  const dryRun = options.dryRun !== false;
  const ledgerPath = options.ledgerPath ?? path.join(dataDir, 'models-ledger.json');
  const tts = path.join(dataDir, 'voice-tts');
  const actions: MigrationAction[] = [];
  let complete = true;

  const remove = (kind: 'remove-dir' | 'remove-file', target: string, reason: string): void => {
    const bytes = sizeOf(target);
    let applied = false;
    if (!dryRun) {
      // A symlink is unlinked, never followed.
      fs.rmSync(target, { recursive: true, force: true });
      applied = !exists(target);
    }
    actions.push({ kind, target, bytes, reason, applied });
  };

  // 1. Cortex-private Qwen directories.
  for (const [name, reason] of [
    ['model-cache', 'private Qwen3-TTS weight cache from the July installer (the shared hub cache is untouched)'],
    ['qwen', 'Qwen runtime kit and venv from the retired Qwen gate'],
  ] as const) {
    const target = path.join(tts, name);
    if (exists(target)) remove('remove-dir', target, reason);
  }

  // 2. The Qwen gate's consent record (a Pocket consent has a different `model`).
  const consentPath = path.join(tts, 'consent.json');
  const consent = readJson(consentPath);
  if (consent && /qwen/i.test(String(consent.model ?? ''))) remove('remove-file', consentPath, 'consent record of the retired Qwen voice download');

  // 3. The Qwen voice prompt written next to the Pocket clone state.
  const profileDir = path.join(tts, 'profiles', 'jarvis');
  const profile = readJson(path.join(profileDir, 'profile.json'));
  if (profile && profile.format === QWEN_PROFILE_FORMAT) {
    remove('remove-file', path.join(profileDir, 'profile.json'), 'Qwen voice-prompt profile record');
    if (exists(path.join(profileDir, 'prompt.pt'))) remove('remove-file', path.join(profileDir, 'prompt.pt'), 'Qwen voice prompt (jarvis-voice.pt copy)');
  }

  // 4. Qwen daemon/model/runtime locks (only if their recorded owner is gone).
  const daemonLock = readJson(path.join(tts, '.daemon.lock'));
  if (daemonLock && /qwen/i.test(String(daemonLock.label ?? '')) && !pidAlive(daemonLock.pid)) {
    remove('remove-file', path.join(tts, '.daemon.lock'), 'stale lock of a Qwen daemon');
  }
  const lockDir = path.join(tts, '.locks');
  let lockNames: string[] = [];
  try { lockNames = fs.readdirSync(lockDir); } catch { /* no locks */ }
  for (const name of lockNames.filter((entry) => /qwen/i.test(entry))) {
    const record = readJson(path.join(lockDir, name));
    if (record && pidAlive(record.pid)) { complete = false; continue; }
    remove('remove-file', path.join(lockDir, name), 'stale Qwen download/runtime lock');
  }

  // 5. Qwen scripts copied into the data dir by earlier installs.
  for (const [relative, reason] of [
    [path.join('scripts', 'tts_qwen.py'), 'Qwen daemon script from an earlier build'],
    [path.join('scripts', 'voice-assets', 'jarvis-voice.pt'), 'Qwen voice prompt from an earlier build'],
  ] as const) {
    const target = path.join(dataDir, relative);
    if (exists(target)) remove('remove-file', target, reason);
  }

  // 6. Duplicate Pocket weights under scripts/voice-assets/pocket-model: removed only when byte-identical to the canonical copy.
  for (const name of POCKET_FILES) {
    const duplicate = path.join(dataDir, 'scripts', 'voice-assets', 'pocket-model', name);
    if (!exists(duplicate)) continue;
    const canonical = path.join(tts, 'pocket-model', name);
    if (!exists(canonical)) {
      actions.push({ kind: 'keep-no-canonical', target: duplicate, bytes: sizeOf(duplicate), reason: 'no canonical copy yet; kept so the voice is not lost (retried next run)', applied: false });
      complete = false;
      continue;
    }
    const sameSize = (() => { try { return fs.statSync(duplicate).size === fs.statSync(canonical).size; } catch { return false; } })();
    if (sameSize && sha256File(duplicate) !== null && sha256File(duplicate) === sha256File(canonical)) {
      const bytes = sizeOf(duplicate);
      let applied = false;
      if (!dryRun) { fs.rmSync(duplicate, { force: true }); applied = !exists(duplicate); }
      actions.push({ kind: 'remove-duplicate', target: duplicate, bytes, reason: 'sha256-identical to voice-tts/pocket-model (one copy only)', applied });
    } else {
      actions.push({ kind: 'keep-different', target: duplicate, bytes: sizeOf(duplicate), reason: 'differs from the canonical copy; left for the user', applied: false });
    }
  }

  // 7. Stale ledger claim of feature `voice-tts` on the Qwen model.
  const ledger = readJson(ledgerPath) as { version?: number; models?: Record<string, Array<{ kind?: string; id?: string }>> } | null;
  const claims = ledger?.models?.[QWEN_CLAIM_KEY];
  if (ledger && claims?.some((row) => row.kind === 'feature' && row.id === 'voice-tts')) {
    let applied = false;
    if (!dryRun) {
      const next = claims.filter((row) => !(row.kind === 'feature' && row.id === 'voice-tts'));
      if (next.length) ledger.models![QWEN_CLAIM_KEY] = next; else delete ledger.models![QWEN_CLAIM_KEY];
      const temporary = `${ledgerPath}.${process.pid}.tmp`;
      fs.writeFileSync(temporary, `${JSON.stringify(ledger, null, 2)}\n`, { mode: 0o600 });
      fs.renameSync(temporary, ledgerPath);
      applied = true;
    }
    actions.push({ kind: 'ledger-release', target: `${ledgerPath}#${QWEN_CLAIM_KEY}`, bytes: 0, reason: 'Cortex no longer uses Qwen3-TTS', applied });
  }

  // 8. A shared HF hub copy is reported, never deleted.
  const hub = options.hubDir ?? process.env.HF_HUB_CACHE ?? path.join(process.env.HF_HOME ?? path.join(os.homedir(), '.cache', 'huggingface'), 'hub');
  const shared = path.join(hub, 'models--Qwen--Qwen3-TTS-12Hz-0.6B-Base');
  if (exists(shared)) {
    actions.push({ kind: 'keep-shared-cache', target: shared, bytes: sizeOf(shared), reason: 'shared Hugging Face cache (other apps may use it); delete it from the Models panel if unwanted', applied: false });
  }

  const freedBytes = actions.filter((a) => (a.applied || dryRun) && a.kind.startsWith('remove')).reduce((sum, a) => sum + a.bytes, 0);
  if (!dryRun && complete) {
    try { fs.mkdirSync(tts, { recursive: true, mode: 0o700 }); fs.writeFileSync(path.join(tts, MARKER), JSON.stringify({ at: Date.now() }), { mode: 0o600 }); } catch { /* marker is an optimisation only */ }
  }
  return { dryRun, dataDir, actions, complete, freedBytes };
}

/** Runs the migration at most once per machine (marker file) and never throws. */
export function migrateLegacyVoiceOnce(options: { dataDir?: string; ledgerPath?: string } = {}): MigrationReport | null {
  const dataDir = options.dataDir ?? defaultDataDir();
  if (exists(path.join(dataDir, 'voice-tts', MARKER))) return null;
  try { return migrateLegacyVoice({ ...options, dataDir, dryRun: false }); } catch { return null; }
}
