import { isDiskFullError } from './disk-space/enospc';
import { FOLDER_ACCESS_DENIED_CODE } from './folder-access/area';
import { NETWORK_UNAVAILABLE_CODE, isNetworkUnavailableMessage } from './network/network-unavailable';

const LOCAL_ERROR_CODES = new Set([
  'EACCES',
  'EISDIR',
  'EMFILE',
  'ENFILE',
  'ENOENT',
  'ENOTDIR',
  'ENOTEMPTY',
  'EPERM',
  'EROFS',
]);

const USER_OR_REMOTE_FAILURE = /\b(auth(?:entication|orization)?|credentials?|log(?:ged)?[ -]?in|sign[ -]?in|api[ -]?key|rate[ -]?limit|quota|billing|offline|network|fetch failed|timed? out|service unavailable|electron app)\b/i;

const LOCAL_REPAIR_SIGNAL = /(?:\b(?:EACCES|EISDIR|EMFILE|ENFILE|ENOENT|ENOTDIR|ENOTEMPTY|EPERM|EROFS)\b|no such file or directory|file or directory (?:does not exist|was not found)|(?:missing|invalid|unreadable) (?:file|path|directory|folder|workspace|config(?:uration)?)|(?:file|path|directory|folder|workspace|config(?:uration)?) (?:is )?(?:missing|invalid|unreadable|not found|does not exist)|cannot find module|module not found|command not found|executable not found|failed to spawn|spawn .+ ENOENT|permission denied|read-only file system)/i;

export function isLikelyLocalFixableError(context: unknown): boolean {
  if (!context || typeof context !== 'object') return false;
  const value = context as Record<string, unknown>;
  const code = typeof value.code === 'string' ? value.code.trim().toUpperCase() : '';
  const text = [value.message, value.stack]
    .filter((entry): entry is string => typeof entry === 'string')
    .join('\n');

  // A full disk cannot be repaired by the AI; the dedicated disk-space message handles it.
  if (isDiskFullError(context) || isDiskFullError(code)) return false;
  // Only the user can grant macOS folder access; the folder access card handles it.
  if (code === FOLDER_ACCESS_DENIED_CODE.toUpperCase()) return false;
  // Being offline is not something a local repair can fix.
  if (code === NETWORK_UNAVAILABLE_CODE.toUpperCase() || isNetworkUnavailableMessage(text)) return false;
  if (USER_OR_REMOTE_FAILURE.test(text)) return false;
  if (LOCAL_ERROR_CODES.has(code)) return true;
  return LOCAL_REPAIR_SIGNAL.test(text);
}

export type FixableProvider = 'claude' | 'codex' | 'meta' | 'local';

export function normalizeFixableProvider(value: unknown): FixableProvider | undefined {
  if (value === 'claude' || value === 'codex' || value === 'meta' || value === 'local') return value;
  return undefined;
}
