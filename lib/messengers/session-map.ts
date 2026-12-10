import fs from 'node:fs';
import path from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { STATE_DIR } from '../paths';
import {
  LEGACY_WHATSAPP_ACCOUNT_ID,
  whatsappContactIdFromSessionKey,
} from './whatsapp-accounts';
import { isWhatsAppAgentProvider } from './providers';

export function readMessengerSessions(file: string): Record<string, unknown> {
  try {
    const data: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid session map');
    return data as Record<string, unknown>;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
}

export function writeMessengerSessions(file: string, sessions: Record<string, unknown>): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(sessions, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, file);
  } finally { fs.rmSync(temporary, { force: true }); }
}

/** Only the host writes the shared map; each worker sends one namespaced key. */
export function handleMessengerSessionMessage(
  child: ChildProcess,
  platform: 'whatsapp' | 'telegram',
  message: unknown,
  accountId = LEGACY_WHATSAPP_ACCOUNT_ID,
): void {
  if (!message || typeof message !== 'object') return;
  const data = message as Record<string, unknown>;
  if (data.type !== 'messenger-session-update' || typeof data.requestId !== 'string') return;
  if (!child.connected || data.requestId.length > 80) return;
  let ok = false;
  try {
    const key = data.key;
    const entry = data.entry as Record<string, unknown>;
    const whatsappKey = typeof key === 'string' ? whatsappContactIdFromSessionKey(key) : null;
    const validKey = typeof key === 'string' && (platform === 'telegram'
      ? /^telegram:[0-9]+$/.test(key)
      : whatsappKey?.accountId === accountId);
    if (!validKey || typeof entry !== 'object' || !entry || Array.isArray(entry)
      || typeof entry.sessionId !== 'string' || !entry.sessionId || entry.sessionId.length > 256
      || !(platform === 'whatsapp' ? isWhatsAppAgentProvider(entry.provider) : ['claude', 'codex', 'local'].includes(String(entry.provider)))
      || typeof entry.name !== 'string' || entry.name.length > 512) throw new Error('Invalid mapping');
    const value: Record<string, unknown> = { sessionId: entry.sessionId, provider: entry.provider, name: entry.name };
    if (typeof entry.slug === 'string' && entry.slug.length <= 256) value.slug = entry.slug;
    // The contact's phone digits name its auto-reply folder (lib/messengers/contact-space.ts).
    if (typeof entry.phone === 'string' && /^[0-9]{5,20}$/.test(entry.phone)) value.phone = entry.phone;
    if (platform === 'whatsapp' && typeof entry.companySlug === 'string' && /^[a-z0-9-]+$/.test(entry.companySlug)) {
      value.companySlug = entry.companySlug;
      value.groupId = key;
    }
    const file = path.join(STATE_DIR, 'sessions.json');
    const sessions = readMessengerSessions(file);
    const current = sessions[key as string] as Record<string, unknown> | undefined;
    const currentSessionId = typeof current?.sessionId === 'string' ? current.sessionId : null;
    const expected = data.expectedSessionId === null || typeof data.expectedSessionId === 'string'
      ? data.expectedSessionId
      : undefined;
    if (expected !== undefined && currentSessionId !== expected) throw new Error('Mapping changed');
    if (value.companySlug && current?.companySlug === value.companySlug && current.previousCompanySession) {
      value.previousCompanySession = current.previousCompanySession;
    }
    sessions[key as string] = value;
    writeMessengerSessions(file, sessions);
    ok = true;
  } catch { /* Do not expose contact data, paths or provider output. */ }
  child.send({ type: 'messenger-session-result', requestId: data.requestId, ok }, () => {});
}
