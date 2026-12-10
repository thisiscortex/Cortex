import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { META_MODEL_API_DIR, META_MODEL_API_MODE_FILE } from '@/lib/paths';

export type MetaAccessMode = 'api_key' | 'subscription';

/** Existing installations keep the API-key transport until they opt in. */
export function metaAccessMode(): MetaAccessMode {
  try {
    const value: unknown = JSON.parse(fs.readFileSync(META_MODEL_API_MODE_FILE, 'utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)
      && (value as { version?: unknown }).version === 1
      && (value as { mode?: unknown }).mode === 'subscription') return 'subscription';
  } catch { /* Missing or invalid preference uses the existing transport. */ }
  return 'api_key';
}

export function saveMetaAccessMode(value: unknown): MetaAccessMode {
  if (value !== 'api_key' && value !== 'subscription') {
    throw Object.assign(new Error('Choose API key or Muse Code subscription.'), { status: 400 });
  }
  fs.mkdirSync(META_MODEL_API_DIR, { recursive: true, mode: 0o700 });
  const temp = path.join(META_MODEL_API_DIR, `.access-mode.${process.pid}.${crypto.randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temp, `${JSON.stringify({ version: 1, mode: value })}\n`, { mode: 0o600, flag: 'wx' });
    fs.renameSync(temp, META_MODEL_API_MODE_FILE);
    try { fs.chmodSync(META_MODEL_API_MODE_FILE, 0o600); } catch { /* Best effort on Windows. */ }
  } finally {
    try { fs.unlinkSync(temp); } catch { /* Rename consumed the temporary file. */ }
  }
  return value;
}
