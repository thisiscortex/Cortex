import fs from 'node:fs';
import { SWEET_WALLET_DASHBOARD_ALCHEMY_KEY_FILE } from '@/lib/paths';
import { writePrivateStateFile } from '@/lib/private-state';

/** Alchemy API keys are short URL-safe tokens; the endpoint embeds them in a path. */
export const ALCHEMY_KEY_PATTERN = /^[A-Za-z0-9_-]{16,256}$/;

export type AlchemyKeySource = 'auto' | 'existing' | 'manual';

/**
 * Accept either a bare key or a pasted endpoint such as
 * `https://eth-mainnet.g.alchemy.com/v2/<key>` and return the key, or '' when
 * the value is not a valid Alchemy key.
 */
export function normalizeAlchemyKey(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const text = raw.trim();
  const fromUrl = text.match(/^https:\/\/[a-z0-9-]+\.g\.alchemy\.com\/v2\/([A-Za-z0-9_-]{16,256})\/?$/i)?.[1];
  const candidate = fromUrl ?? text;
  return ALCHEMY_KEY_PATTERN.test(candidate) ? candidate : '';
}

/** The key saved by the user's Alchemy connection, or '' when none is stored. */
export function readStoredAlchemyKey(): string {
  try {
    const stat = fs.lstatSync(SWEET_WALLET_DASHBOARD_ALCHEMY_KEY_FILE);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4_096) return '';
    const parsed = JSON.parse(fs.readFileSync(SWEET_WALLET_DASHBOARD_ALCHEMY_KEY_FILE, 'utf8')) as { apiKey?: unknown };
    return normalizeAlchemyKey(parsed?.apiKey);
  } catch {
    return '';
  }
}

export function storedAlchemyKeySource(): AlchemyKeySource | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(SWEET_WALLET_DASHBOARD_ALCHEMY_KEY_FILE, 'utf8')) as { source?: unknown };
    return parsed.source === 'auto' || parsed.source === 'existing' || parsed.source === 'manual' ? parsed.source : null;
  } catch {
    return null;
  }
}

/** Networks the stored key was found not to cover, from the last probe. */
export function storedAlchemyMissingNetworks(): string[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(SWEET_WALLET_DASHBOARD_ALCHEMY_KEY_FILE, 'utf8')) as { missingNetworks?: unknown };
    return Array.isArray(parsed.missingNetworks)
      ? parsed.missingNetworks.filter((id): id is string => typeof id === 'string' && /^[a-z0-9-]{3,40}$/.test(id)).slice(0, 16)
      : [];
  } catch {
    return [];
  }
}

export function saveStoredAlchemyKey(raw: unknown, source: AlchemyKeySource = 'manual'): void {
  const apiKey = normalizeAlchemyKey(raw);
  if (!apiKey) throw new Error('That is not a valid Alchemy API key.');
  writePrivateStateFile(
    SWEET_WALLET_DASHBOARD_ALCHEMY_KEY_FILE,
    `${JSON.stringify({ apiKey, source, savedAt: new Date().toISOString() })}\n`,
  );
}

export function clearStoredAlchemyKey(): void {
  fs.rmSync(SWEET_WALLET_DASHBOARD_ALCHEMY_KEY_FILE, { force: true });
}
