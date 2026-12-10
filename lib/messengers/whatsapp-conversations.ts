import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getEngine } from '../engines';
import { locateMetadataSessionCwd } from '../session-metadata/resolve';
import { STATE_DIR } from '../paths';
import { contactDir } from './contact-space';
import {
  getWhatsAppAccount,
  listWhatsAppAccounts,
  whatsappContactIdFromSessionKey,
  type WhatsAppProvider,
} from './whatsapp-accounts';
import { isWhatsAppAgentProvider } from './providers';

const SESSIONS_FILE = path.join(STATE_DIR, 'sessions.json');

export interface WhatsAppConversationMapping {
  accountId: string;
  key: string;
  provider: WhatsAppProvider;
  sessionId: string | null;
  name: string;
  phone?: string;
}
export interface WhatsAppConversationCandidate {
  provider: WhatsAppProvider;
  sessionId: string;
  slug: string;
  title: string;
  mtime: number;
  active: boolean;
  previous: boolean;
}

export class WhatsAppConversationSelectionError extends Error {
  constructor(public readonly code: 'conversation_changed') {
    super('The active conversation changed. Review it and try again.');
  }
}
function readSessions(): Record<string, unknown> {
  try {
    const value = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return {};
    throw new Error('The messenger session map is unavailable.');
  }
}

function writeSessions(value: Record<string, unknown>): void {
  fs.mkdirSync(path.dirname(SESSIONS_FILE), { recursive: true, mode: 0o700 });
  const temporary = `${SESSIONS_FILE}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(temporary, SESSIONS_FILE);
  } finally { fs.rmSync(temporary, { force: true }); }
}

function sameDirectory(left: string, right: string): boolean {
  const canonical = (value: string) => {
    try { return fs.realpathSync(value); } catch { return path.resolve(value); }
  };
  return canonical(left) === canonical(right);
}

function mappingFromEntry(accountId: string, key: string, entry: unknown): WhatsAppConversationMapping | null {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const value = entry as Record<string, unknown>;
  if (!isWhatsAppAgentProvider(value.provider)) return null;
  if (value.sessionId !== null && typeof value.sessionId !== 'string') return null;
  return {
    accountId,
    key,
    provider: value.provider,
    sessionId: typeof value.sessionId === 'string' && value.sessionId ? value.sessionId : null,
    name: typeof value.name === 'string' && value.name ? value.name : key,
    ...(typeof value.phone === 'string' ? { phone: value.phone } : {}),
  };
}

export function readWhatsAppConversationMapping(accountId: string, key: string): WhatsAppConversationMapping | null {
  getWhatsAppAccount(accountId);
  const parsed = whatsappContactIdFromSessionKey(key);
  if (parsed?.accountId !== accountId) throw new Error('That contact does not belong to this WhatsApp account.');
  return mappingFromEntry(accountId, key, readSessions()[key]);
}

function sessionDirectory(provider: WhatsAppProvider, sessionId: string): { cwd: string; slug: string } | null {
  const engine = getEngine(provider);
  for (const project of engine.listProjects()) {
    if (!project.sessions.some((session) => session.sessionId === sessionId)) continue;
    const cwd = locateMetadataSessionCwd(provider, project.slug, sessionId, {
      locateTranscript: engine.getSessionFilePath,
    }).cwd;
    if (cwd) return { cwd, slug: project.slug };
  }
  return null;
}

export function listWhatsAppConversationCandidates(input: {
  accountId: string;
  key: string;
  provider?: WhatsAppProvider;
}): WhatsAppConversationCandidate[] {
  getWhatsAppAccount(input.accountId);
  const parsed = whatsappContactIdFromSessionKey(input.key);
  if (parsed?.accountId !== input.accountId) throw new Error('That contact does not belong to this WhatsApp account.');
  const sessions = readSessions();
  const entry = sessions[input.key] as Record<string, unknown> | undefined;
  const current = mappingFromEntry(input.accountId, input.key, entry);
  const provider = input.provider || current?.provider;
  if (!provider || !isWhatsAppAgentProvider(provider) || (current?.provider && provider !== current.provider)) return [];
  const previousId = typeof entry?.lastSessionId === 'string' ? entry.lastSessionId : null;
  const previousProvider = isWhatsAppAgentProvider(entry?.lastProvider) ? entry.lastProvider : null;
  const expected = contactDir('whatsapp', input.key, sessions, input.accountId);
  const engine = getEngine(provider);
  const result: WhatsAppConversationCandidate[] = [];
  const seen = new Set<string>();
  let scanned = 0;
  projects: for (const project of engine.listProjects()) {
    for (const session of project.sessions) {
      scanned += 1;
      if (scanned > 500) break projects;
      if (!session.sessionId || session.sessionId.length > 256 || seen.has(session.sessionId)) continue;
      const cwd = locateMetadataSessionCwd(provider, project.slug, session.sessionId, {
        locateTranscript: engine.getSessionFilePath,
      }).cwd;
      if (!cwd || !sameDirectory(cwd, expected)) continue;
      seen.add(session.sessionId);
      result.push({
        provider,
        sessionId: session.sessionId,
        slug: project.slug,
        title: String(session.title || 'Auto Reply conversation').trim().slice(0, 160),
        mtime: Number.isFinite(session.mtime) ? session.mtime : 0,
        active: current?.sessionId === session.sessionId,
        previous: previousProvider === provider && previousId === session.sessionId,
      });
    }
  }
  return result.sort((left, right) => right.mtime - left.mtime).slice(0, 50);
}

export function selectWhatsAppConversation(input: {
  accountId: string;
  key: string;
  provider: WhatsAppProvider;
  sessionId: string | null;
  expectedSessionId?: string | null;
}): WhatsAppConversationMapping {
  getWhatsAppAccount(input.accountId);
  const parsed = whatsappContactIdFromSessionKey(input.key);
  if (parsed?.accountId !== input.accountId) throw new Error('That contact does not belong to this WhatsApp account.');
  if (!isWhatsAppAgentProvider(input.provider)) throw new Error('Unsupported WhatsApp conversation provider.');
  if (input.sessionId !== null && (!input.sessionId || input.sessionId.length > 256)) throw new Error('Invalid provider session.');

  const sessions = readSessions();
  const current = sessions[input.key];
  const previous = mappingFromEntry(input.accountId, input.key, current);
  if (input.expectedSessionId !== undefined && previous?.sessionId !== input.expectedSessionId) {
    throw new WhatsAppConversationSelectionError('conversation_changed');
  }
  if (input.sessionId) {
    const located = sessionDirectory(input.provider, input.sessionId);
    if (!located) throw new Error('That provider conversation was not found.');
    const expected = contactDir('whatsapp', input.key, sessions, input.accountId);
    if (!sameDirectory(located.cwd, expected)) throw new Error('That conversation belongs to a different WhatsApp contact.');
  }

  const phone = parsed.contactId.replace(/@(?:c\.us|lid)$/, '').replace(/\D/g, '');
  const mapping: WhatsAppConversationMapping = {
    accountId: input.accountId,
    key: input.key,
    provider: input.provider,
    sessionId: input.sessionId,
    name: previous?.name || (current && typeof current === 'object' && !Array.isArray(current)
      && typeof (current as Record<string, unknown>).name === 'string'
      ? String((current as Record<string, unknown>).name) : parsed.contactId),
    ...(previous?.phone || phone ? { phone: previous?.phone || phone } : {}),
  };
  const lastSessionId = previous?.sessionId || (current && typeof current === 'object' && !Array.isArray(current)
    && typeof (current as Record<string, unknown>).lastSessionId === 'string'
    ? String((current as Record<string, unknown>).lastSessionId) : null);
  const priorProvider = current && typeof current === 'object' && !Array.isArray(current)
    ? (current as Record<string, unknown>).lastProvider : null;
  const lastProvider = previous?.sessionId ? previous.provider
    : isWhatsAppAgentProvider(priorProvider) ? priorProvider : null;
  sessions[input.key] = {
    sessionId: mapping.sessionId,
    provider: mapping.provider,
    name: mapping.name,
    ...(mapping.phone ? { phone: mapping.phone } : {}),
    ...(mapping.sessionId === null && lastSessionId ? { lastSessionId } : {}),
    ...(mapping.sessionId === null && lastSessionId && lastProvider ? { lastProvider } : {}),
  };
  writeSessions(sessions);
  return mapping;
}

export function findWhatsAppConversationOwner(input: {
  provider: WhatsAppProvider;
  sessionId: string;
}): (WhatsAppConversationMapping & { accountLabel: string; active: boolean; multipleAccounts: boolean }) | null {
  if (!input.sessionId || input.sessionId.length > 256) return null;
  const located = sessionDirectory(input.provider, input.sessionId);
  if (!located) return null;
  const sessions = readSessions();
  const accounts = listWhatsAppAccounts();
  for (const account of accounts) {
    for (const [key, entry] of Object.entries(sessions)) {
      const parsed = whatsappContactIdFromSessionKey(key);
      if (parsed?.accountId !== account.id) continue;
      const expected = contactDir('whatsapp', key, sessions, account.id);
      if (!sameDirectory(located.cwd, expected)) continue;
      const current = mappingFromEntry(account.id, key, entry);
      return {
        accountId: account.id,
        accountLabel: account.label,
        multipleAccounts: accounts.length > 1,
        key,
        provider: input.provider,
        sessionId: input.sessionId,
        name: current?.name || parsed.contactId,
        ...(current?.phone ? { phone: current.phone } : {}),
        active: current?.provider === input.provider && current.sessionId === input.sessionId,
      };
    }
  }
  return null;
}
