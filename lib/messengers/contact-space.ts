import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { STATE_DIR } from '../paths';
import {
  LEGACY_WHATSAPP_ACCOUNT_ID,
  whatsappAccountPaths,
  whatsappContactIdFromSessionKey,
  whatsappSessionKey,
} from './whatsapp-accounts';
import { ContactError, normalizePhone, type TelegramRef } from './contacts';
import { cwdToSlug } from '../sessions';

/**
 * The auto-reply folders the owner manages from the messenger panels. Mirrors
 * bot/shared/contact-space.js, which decides what a turn may read:
 *
 *   <run dir>/knowledge/        shared reference files for every contact
 *   <run dir>/contacts/ar_<platform>_<name>_<phone or id>/   one contact's files and optional PERSONA.md
 */
export type MessengerPlatform = 'whatsapp' | 'telegram';

export const PERSONA_FILE = 'PERSONA.md';
export const PERSONA_MAX_CHARS = 4000;

export interface ContactSpaceEntry {
  key: string;
  name: string;
  /** Provider selected for the contact's next reply. */
  provider: string;
  /** Provider that owns `sessionId`; may differ after starting fresh elsewhere. */
  sessionProvider?: string;
  /** Session currently selected for the next reply; absent while a fresh conversation is queued. */
  activeSessionId?: string;
  sessionId?: string;
  slug?: string;
  /** Folder name, `ar_<platform>_<name>_<phone or id>`: also the project name in the Auto-reply tab. */
  folder: string;
  persona: string;
  /** Added by the owner ahead of time; the bot has not answered this contact yet. */
  waiting: boolean;
  /**
   * A Telegram contact added by phone or @username whose user id is not known
   * yet: the folder is linked on their first message, when Telegram shows the
   * same phone or username.
   */
  pendingBy?: 'phone' | 'username';
}

export function messengerRunDir(platform: MessengerPlatform, accountId = LEGACY_WHATSAPP_ACCOUNT_ID): string {
  return platform === 'whatsapp'
    ? whatsappAccountPaths(accountId).runDir
    : path.join(STATE_DIR, 'telegram-autoreply');
}

export function knowledgeDir(platform: MessengerPlatform, accountId = LEGACY_WHATSAPP_ACCOUNT_ID): string {
  return path.join(messengerRunDir(platform, accountId), 'knowledge');
}

const platformOf = (key: string): MessengerPlatform => (String(key).startsWith('telegram:') ? 'telegram' : 'whatsapp');

/** The trailing phone or id that identifies a contact's folder (same rule as the worker). */
export function contactIdPart(key: string, phone?: string): string {
  const parsed = whatsappContactIdFromSessionKey(String(key));
  const raw = parsed?.contactId ?? String(key);
  const digits = String(phone || '').replace(/\D/g, '').slice(0, 20);
  if (digits) return digits;
  if (platformOf(raw) === 'telegram') return raw.slice('telegram:'.length).replace(/\D/g, '').slice(0, 20) || '_';
  const number = /^([0-9]+)@c\.us$/.exec(raw);
  return number ? number[1].slice(0, 20) : `lid_${raw.replace(/\D/g, '').slice(0, 30) || '_'}`;
}

/** "José Müller Ñoño" -> "jose_muller_nono"; nothing usable -> "". */
export function nameSlug(name?: string): string {
  return String(name || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32)
    .replace(/_+$/, '');
}

/**
 * Same rule as the worker: `ar_<platform>_<name>_<phone or id>`, or without the
 * name when none is known. `84901234567@c.us` named Lan ->
 * `ar_whatsapp_lan_84901234567`; an `@lid` contact uses the phone the worker
 * resolved (`lid_<lid>` while unknown); Telegram uses the user id.
 */
export function contactFolderName(key: string, phone?: string, name?: string): string {
  const id = contactIdPart(key, phone);
  const slug = nameSlug(name);
  return `ar_${platformOf(key)}_${slug && !/^[0-9_]+$/.test(slug) ? `${slug}_` : ''}${id}`;
}

/** This contact's existing folder whatever name it was created with (same rule as the worker). */
export function findContactFolder(folders: string[], key: string, phone?: string): string | null {
  const platform = platformOf(key);
  const id = contactIdPart(key, phone);
  const plain = `ar_${platform}_${id}`;
  if (folders.includes(plain)) return plain;
  const prefix = `ar_${platform}_`;
  const suffix = `_${id}`;
  return folders.find((folder) => folder.startsWith(prefix)
    && folder.endsWith(suffix)
    && folder.length > prefix.length + suffix.length
    && /^[a-z0-9_]+$/.test(folder.slice(prefix.length))
    && !/^ar_telegram_(phone|user)_/.test(folder)
    && !(id.startsWith('lid_') ? false : folder.endsWith(`_lid${suffix}`))) ?? null;
}

/** Folder names from before contacts were named by phone (the worker moves them). */
function legacyFolderNames(key: string): string[] {
  return [String(key).replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '_').slice(0, 120) || '_', contactFolderName(key)];
}

/** A one-to-one contact key as the workers store it (never a group). */
export function isContactKey(
  platform: MessengerPlatform,
  key: unknown,
  accountId = LEGACY_WHATSAPP_ACCOUNT_ID,
): key is string {
  if (typeof key !== 'string') return false;
  if (platform === 'telegram') return /^telegram:[0-9]+$/.test(key) || PENDING_KEY.test(key);
  const parsed = whatsappContactIdFromSessionKey(key);
  return parsed?.accountId === accountId && /@(?:c\.us|lid)$/.test(parsed.contactId);
}

/**
 * A Telegram contact prepared by phone or @username before its user id is
 * known. Same folder names as `pendingFolderNames` in bot/shared/contact-space.js.
 */
const PENDING_KEY = /^telegram-(phone|user):([0-9]{5,20}|[a-z][a-z0-9_]{3,31})$/;
const PENDING_FOLDER = /^ar_telegram_(phone|user)_([0-9]{5,20}|[a-z][a-z0-9_]{3,31})$/;

function pendingFolder(key: string): string | null {
  const match = PENDING_KEY.exec(key);
  if (!match) return null;
  if (match[1] === 'phone' && !/^[0-9]+$/.test(match[2])) return null;
  if (match[1] === 'user' && !/^[a-z]/.test(match[2])) return null;
  return `ar_telegram_${match[1]}_${match[2]}`;
}

function readSessions(): Record<string, unknown> {
  try {
    const sessions = JSON.parse(fs.readFileSync(path.join(STATE_DIR, 'sessions.json'), 'utf8'));
    return sessions && typeof sessions === 'object' && !Array.isArray(sessions) ? sessions : {};
  } catch {
    return {};
  }
}

function phoneOf(entry: unknown): string {
  const phone = entry && typeof entry === 'object' ? (entry as Record<string, unknown>).phone : undefined;
  return typeof phone === 'string' && /^[0-9]{5,20}$/.test(phone) ? phone : '';
}

/**
 * The folder a contact's turns use. Until the worker has moved an older folder
 * (on the contact's next turn), an existing older folder is used, so a persona
 * saved here is never left behind in a folder the worker no longer reads.
 */
export function contactDir(
  platform: MessengerPlatform,
  key: string,
  sessions: Record<string, unknown> = readSessions(),
  accountId = LEGACY_WHATSAPP_ACCOUNT_ID,
): string {
  const contacts = path.join(messengerRunDir(platform, accountId), 'contacts');
  const pending = platform === 'telegram' ? pendingFolder(key) : null;
  if (pending) return path.join(contacts, pending);
  const phone = phoneOf(sessions[key]);
  const folders = contactFolders(platform, accountId);
  const existing = findContactFolder(folders, key, phone) ?? (phone ? findContactFolder(folders, key) : null);
  if (existing) return path.join(contacts, existing);
  const legacy = legacyFolderNames(key).find((name) => folders.includes(name));
  return path.join(contacts, legacy ?? contactFolderName(key, phone, nameOf(sessions[key])));
}

function nameOf(entry: unknown): string {
  const name = entry && typeof entry === 'object' ? (entry as Record<string, unknown>).name : undefined;
  return typeof name === 'string' ? name : '';
}

function readPersona(dir: string): string {
  try {
    return fs.readFileSync(path.join(dir, PERSONA_FILE), 'utf8').trim().slice(0, PERSONA_MAX_CHARS);
  } catch {
    return '';
  }
}

const PREPARED_FOLDER = /^ar_(whatsapp|telegram)_(?:([a-z0-9_]+)_)?([0-9]{5,20})$/;

/** The key the worker will use for a folder the owner created ahead of time, and its display name. */
function preparedContact(platform: MessengerPlatform, folder: string, accountId: string): { key: string; name: string } | null {
  if (/^ar_telegram_(phone|user)_/.test(folder) || /(^|_)lid_[0-9]+$/.test(folder.slice(`ar_${platform}_`.length))) return null;
  const match = PREPARED_FOLDER.exec(folder);
  if (!match || match[1] !== platform) return null;
  const id = match[3];
  const shown = platform === 'whatsapp' ? `+${id}` : `id:${id}`;
  return {
    key: platform === 'whatsapp' ? whatsappSessionKey(accountId, `${id}@c.us`) : `telegram:${id}`,
    name: match[2] ? `${match[2].replace(/_/g, ' ')} (${shown})` : shown,
  };
}

function contactFolders(platform: MessengerPlatform, accountId = LEGACY_WHATSAPP_ACCOUNT_ID): string[] {
  try {
    return fs.readdirSync(path.join(messengerRunDir(platform, accountId), 'contacts'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

/**
 * Contacts the bot has talked to, from the shared session map, plus the
 * folders the owner created ahead of time for people who have not written yet.
 */
export function listContacts(platform: MessengerPlatform, accountId = LEGACY_WHATSAPP_ACCOUNT_ID): ContactSpaceEntry[] {
  const sessions = readSessions();
  const talked = Object.entries(sessions)
    .filter(([key, entry]) => isContactKey(platform, key, accountId)
      && !(entry && typeof entry === 'object' && 'companySlug' in entry))
    .map(([key, entry]) => {
      const record = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {};
      const dir = contactDir(platform, key, sessions, accountId);
      const viewSessionId = typeof record.sessionId === 'string' && record.sessionId
        ? record.sessionId
        : typeof record.lastSessionId === 'string' && record.lastSessionId ? record.lastSessionId : null;
      const viewProvider = typeof record.sessionId === 'string' && record.sessionId
        ? record.provider
        : record.lastProvider;
      return {
        key,
        name: typeof record.name === 'string' && record.name ? record.name : key,
        provider: typeof record.provider === 'string' ? record.provider : '',
        ...(typeof record.sessionId === 'string' && record.sessionId ? { activeSessionId: record.sessionId } : {}),
        ...(viewSessionId ? {
          sessionId: viewSessionId,
          sessionProvider: viewProvider === 'claude' || viewProvider === 'codex'
            ? viewProvider
            : (typeof record.provider === 'string' ? record.provider : ''),
        } : {}),
        slug: cwdToSlug(dir),
        folder: path.basename(dir),
        persona: readPersona(dir),
        waiting: false,
      };
    });
  const known = new Set(talked.map((contact) => contact.folder));
  const prepared = contactFolders(platform, accountId).flatMap((folder): ContactSpaceEntry[] => {
    if (known.has(folder)) return [];
    const persona = readPersona(path.join(messengerRunDir(platform, accountId), 'contacts', folder));
    const pending = platform === 'telegram' ? PENDING_FOLDER.exec(folder) : null;
    if (pending) {
      const byPhone = pending[1] === 'phone';
      if (byPhone ? !/^[0-9]+$/.test(pending[2]) : !/^[a-z]/.test(pending[2])) return [];
      return [{
        key: `telegram-${pending[1]}:${pending[2]}`,
        name: byPhone ? `+${pending[2]}` : `@${pending[2]}`,
        provider: '',
        folder,
        persona,
        waiting: true,
        pendingBy: byPhone ? 'phone' : 'username',
      }];
    }
    const contact = preparedContact(platform, folder, accountId);
    if (!contact) return [];
    return [{ ...contact, provider: '', folder, persona, waiting: true }];
  });
  return [...talked, ...prepared].sort((a, b) => Number(a.waiting) - Number(b.waiting) || a.name.localeCompare(b.name));
}

export type TelegramResolver = (ref: TelegramRef) => Promise<{ ok: true; userId: string; username?: string } | { ok: false; code: string; error: string }>;

export interface PreparedContact {
  key: string;
  /** Telegram only: false when the user id could not be found yet. */
  resolved: boolean;
}

/**
 * A Telegram contact as the owner types it: `@username`, a phone number
 * starting with `+` or `0`, or a numeric user id (`123456789` or `id:123456789`).
 */
export function parseTelegramContact(input: unknown): TelegramRef {
  const raw = typeof input === 'string' ? input.trim() : '';
  const username = /^@?([A-Za-z][A-Za-z0-9_]{3,31})$/.exec(raw);
  if (username && (raw.startsWith('@') || /[A-Za-z_]/.test(raw))) return { kind: 'username', value: `@${username[1].toLowerCase()}` };
  const id = /^(?:id:)?\s*([0-9]{5,20})$/i.exec(raw);
  if (id && !/^[+0]/.test(raw)) return { kind: 'id', value: `id:${id[1]}` };
  if (/^[+0]/.test(raw)) return { kind: 'phone', value: `+${normalizePhone(raw)}` };
  throw new ContactError('Enter a Telegram @username, a phone number starting with + or 0, or a numeric user id.');
}

function moveInto(contacts: string, from: string, to: string): void {
  const source = path.join(contacts, from);
  const target = path.join(contacts, to);
  if (from === to || !fs.existsSync(source) || fs.existsSync(target)) return;
  try { fs.renameSync(source, target); } catch { /* both stay; the worker adopts it later */ }
}

/**
 * Creates a contact's folder before the person has written, so the owner can
 * put files and a persona there first. WhatsApp takes a phone number (the
 * worker names the folder by phone, also for anonymous `@lid` senders).
 * Telegram folders are named by user id, so a phone or @username is first
 * looked up through the running worker; when Telegram does not reveal the id
 * (Telegram stopped, number hidden, unknown id), the folder is named by what
 * was typed and the worker links it on the person's first message, phone
 * before username. An id that cannot be looked up is used as the id.
 */
export async function prepareContact(
  platform: MessengerPlatform,
  input: unknown,
  resolve?: TelegramResolver,
  accountId = LEGACY_WHATSAPP_ACCOUNT_ID,
): Promise<PreparedContact> {
  if (platform === 'whatsapp') {
    const key = whatsappSessionKey(accountId, `${normalizePhone(input)}@c.us`);
    fs.mkdirSync(contactDir(platform, key, readSessions(), accountId), { recursive: true });
    return { key, resolved: true };
  }
  const ref = parseTelegramContact(input);
  const contacts = path.join(messengerRunDir(platform, accountId), 'contacts');
  const typed = ref.kind === 'phone'
    ? `telegram-phone:${ref.value.slice(1)}`
    : ref.kind === 'username' ? `telegram-user:${ref.value.slice(1)}` : `telegram:${ref.value.slice('id:'.length)}`;
  const found = resolve ? await resolve(ref).catch(() => null) : null;
  if (found && found.ok) {
    const key = `telegram:${found.userId}`;
    const idFolder = findContactFolder(contactFolders(platform, accountId), key) ?? contactFolderName(key, '', found.username);
    // A folder prepared earlier by phone or username becomes the id folder now.
    if (typed !== key) moveInto(contacts, path.basename(contactDir(platform, typed, readSessions(), accountId)), idFolder);
    if (found.username) moveInto(contacts, `ar_telegram_user_${found.username}`, idFolder);
    fs.mkdirSync(path.join(contacts, idFolder), { recursive: true });
    return { key, resolved: true };
  }
  fs.mkdirSync(contactDir(platform, typed, readSessions(), accountId), { recursive: true });
  return { key: typed, resolved: ref.kind === 'id' };
}

/** Saves a contact's own persona; an empty text removes it (shared persona again). */
export function writeContactPersona(
  platform: MessengerPlatform,
  key: string,
  persona: string,
  accountId = LEGACY_WHATSAPP_ACCOUNT_ID,
): void {
  const dir = contactDir(platform, key, readSessions(), accountId);
  const file = path.join(dir, PERSONA_FILE);
  const text = persona.trim();
  if (!text) {
    fs.rmSync(file, { force: true });
    return;
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, `${text}\n`, { mode: 0o600 });
}

/** Opens a folder in the system file manager, creating it first. */
export function openFolder(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
  const child = spawn(command, [dir], { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => { /* no file manager: nothing to open */ });
  child.unref();
}
