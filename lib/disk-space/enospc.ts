/** Classification of "the disk is full" failures. Pure; used by client and server. */
const DISK_FULL_CODES = new Set(['ENOSPC', 'EDQUOT']);
const DISK_FULL_TEXT = /\b(ENOSPC|EDQUOT)\b|no space left on device|not enough (?:space|room) on the disk|there is not enough space on the disk|disk quota exceeded|insufficient disk space|disk (?:is )?full/i;

export function isDiskFullText(text: unknown): boolean {
  return typeof text === 'string' && DISK_FULL_TEXT.test(text);
}

/** True for an Error/context/code-bearing value that reports a full disk or exhausted quota. */
export function isDiskFullError(value: unknown): boolean {
  if (typeof value === 'string') return isDiskFullText(value);
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  const code = typeof v.code === 'string' ? v.code.trim().toUpperCase() : '';
  if (DISK_FULL_CODES.has(code)) return true;
  if (typeof v.errno === 'string' && DISK_FULL_CODES.has(v.errno.toUpperCase())) return true;
  return isDiskFullText(v.message) || isDiskFullText(v.error) || isDiskFullText(v.stack);
}
