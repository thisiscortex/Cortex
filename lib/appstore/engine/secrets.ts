import { randomBytes } from 'crypto';
import type { AppSecret } from '../manifest';
import { appPaths } from '../paths';
import { atomicWriteJson, readJsonFile } from '../fs';

/**
 * Generate declared secrets once, then never again.
 *
 * The preservation is the whole point. OpenBot's SUPERVISOR_TOKEN authenticates
 * containers that are already running, and its KEY_ENCRYPTION_KEY decrypts
 * credentials already in a database — rotating either during a repair is not a
 * fresh start, it is data loss. The installer does this by reading its own
 * generated env file back; here the values live in the Cortex-owned settings
 * file, which sits outside `current/` and so survives the install being
 * replaced wholesale.
 */

function encode(bytes: Buffer, encoding: AppSecret['encoding']): string {
  return bytes.toString(encoding === 'base64url' ? 'base64url' : encoding);
}

/**
 * Returns the full secret set: existing values untouched, missing ones created.
 * Writing only when something was actually generated keeps a repair from
 * touching the file at all in the common case.
 */
export function ensureAppSecrets(appId: string, declared: readonly AppSecret[]): Record<string, string> {
  const file = appPaths(appId).settingsFile;
  const settings = readJsonFile<Record<string, unknown>>(file) ?? {};
  const resolved: Record<string, string> = {};
  let generated = false;

  for (const secret of declared) {
    const existing = settings[secret.name];
    if (typeof existing === 'string' && existing.length > 0) {
      resolved[secret.name] = existing;
      continue;
    }
    const value = encode(randomBytes(secret.bytes), secret.encoding);
    settings[secret.name] = value;
    resolved[secret.name] = value;
    generated = true;
  }

  if (generated) atomicWriteJson(file, settings);
  return resolved;
}
