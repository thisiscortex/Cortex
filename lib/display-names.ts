import fs from 'node:fs';
import { isChatLockSessionProtected } from '@/lib/chat-lock/filter';
import path from 'node:path';
import type { EngineKind } from '@/lib/engines/types';
import { DISPLAY_NAMES_FILE } from '@/lib/paths';
import { writePrivateStateFileInSharedDirectory } from '@/lib/private-state';

const SCHEMA_VERSION = 1;
const MAX_NAME_LENGTH = 120;
const MAX_IDENTITY_LENGTH = 512;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

interface DisplayNameRecord {
  name: string;
  updatedAt: number;
}

interface DisplayNameStore {
  schemaVersion: 1;
  projects: Record<string, DisplayNameRecord>;
  sessions: Record<string, DisplayNameRecord>;
}

const storeCache = new Map<string, { signature: string; store: DisplayNameStore }>();
const storeReadCounts = new Map<string, number>();

export interface ProviderDisplayNames {
  projects: Record<string, string>;
  sessions: Record<string, string>;
}

export class DisplayNameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DisplayNameError';
  }
}

function emptyStore(): DisplayNameStore {
  return { schemaVersion: SCHEMA_VERSION, projects: {}, sessions: {} };
}

function validRecord(value: unknown): value is DisplayNameRecord {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<DisplayNameRecord>;
  return typeof record.name === 'string' && !!record.name && record.name.length <= MAX_NAME_LENGTH
    && !CONTROL_CHARACTERS.test(record.name) && Number.isFinite(record.updatedAt);
}

function readStore(filePath: string): DisplayNameStore {
  const resolved = path.resolve(filePath);
  let signature = 'missing';
  try {
    const stat = fs.statSync(filePath);
    signature = `${stat.mtimeMs}:${stat.size}`;
  } catch { /* A missing file is an empty stable store until a module write invalidates it. */ }
  const cached = storeCache.get(resolved);
  if (cached?.signature === signature) return cached.store;
  let store = emptyStore();
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<DisplayNameStore>;
    if (parsed.schemaVersion === SCHEMA_VERSION) {
      const projects = Object.fromEntries(Object.entries(parsed.projects || {}).filter(([, value]) => validRecord(value)));
      const sessions = Object.fromEntries(Object.entries(parsed.sessions || {}).filter(([, value]) => validRecord(value)));
      store = { schemaVersion: SCHEMA_VERSION, projects, sessions } as DisplayNameStore;
    }
    storeReadCounts.set(resolved, (storeReadCounts.get(resolved) || 0) + 1);
  } catch { /* Missing or corrupt state is an empty store. */ }
  storeCache.set(resolved, { signature, store });
  return store;
}

function writeStore(store: DisplayNameStore, filePath: string): void {
  writePrivateStateFileInSharedDirectory(filePath, `${JSON.stringify(store, null, 2)}\n`);
  storeCache.delete(path.resolve(filePath));
}

function editableStore(filePath: string): DisplayNameStore {
  const store = readStore(filePath);
  return {
    schemaVersion: SCHEMA_VERSION,
    projects: Object.fromEntries(Object.entries(store.projects).map(([key, value]) => [key, { ...value }])),
    sessions: Object.fromEntries(Object.entries(store.sessions).map(([key, value]) => [key, { ...value }])),
  };
}

function identity(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value || value.length > MAX_IDENTITY_LENGTH || CONTROL_CHARACTERS.test(value)) {
    throw new DisplayNameError(`A valid ${label} is required.`);
  }
  return value;
}

function projectKey(provider: EngineKind, slug: string): string {
  return `${provider}\0${slug}`;
}

function sessionKey(provider: EngineKind, slug: string, sessionId: string): string {
  return `${provider}\0${slug}\0${sessionId}`;
}

export function normalizeDisplayName(value: unknown): string | null {
  if (typeof value !== 'string') throw new DisplayNameError('Name must be text.');
  const name = value.trim();
  if (!name) return null;
  if (name.length > MAX_NAME_LENGTH || CONTROL_CHARACTERS.test(name)) {
    throw new DisplayNameError('Name must be at most 120 characters with no control characters.');
  }
  return name;
}

export function readProviderDisplayNames(
  provider: EngineKind,
  filePath = DISPLAY_NAMES_FILE,
): ProviderDisplayNames {
  const store = readStore(filePath);
  const prefix = `${provider}\0`;
  const projects: Record<string, string> = {};
  const sessions: Record<string, string> = {};
  for (const [key, record] of Object.entries(store.projects)) {
    if (key.startsWith(prefix)) projects[key.slice(prefix.length)] = record.name;
  }
  for (const [key, record] of Object.entries(store.sessions)) {
    if (!key.startsWith(prefix)) continue;
    const identity = key.slice(prefix.length);
    const separator = identity.lastIndexOf('\0');
    const sessionId = separator >= 0 ? identity.slice(separator + 1) : '';
    if (!isChatLockSessionProtected(provider, sessionId)) sessions[identity] = record.name;
  }
  return { projects, sessions };
}

export function readSessionDisplayName(
  provider: EngineKind,
  slug: string,
  sessionId: string,
  filePath = DISPLAY_NAMES_FILE,
): string | null {
  if (isChatLockSessionProtected(provider, sessionId)) return null;
  return readStore(filePath).sessions[sessionKey(provider, slug, sessionId)]?.name ?? null;
}

export function resetDisplayNameCacheForTest(): void {
  storeCache.clear();
  storeReadCounts.clear();
}

export function displayNameStoreReadCountForTest(filePath = DISPLAY_NAMES_FILE): number {
  return storeReadCounts.get(path.resolve(filePath)) || 0;
}

export function setProjectDisplayName(
  provider: EngineKind,
  slugValue: unknown,
  nameValue: unknown,
  filePath = DISPLAY_NAMES_FILE,
): string | null {
  const slug = identity(slugValue, 'project slug');
  const name = normalizeDisplayName(nameValue);
  const store = editableStore(filePath);
  const key = projectKey(provider, slug);
  if (name) store.projects[key] = { name, updatedAt: Date.now() };
  else delete store.projects[key];
  writeStore(store, filePath);
  return name;
}

export function setSessionDisplayName(
  provider: EngineKind,
  slugValue: unknown,
  sessionIdValue: unknown,
  nameValue: unknown,
  filePath = DISPLAY_NAMES_FILE,
): string | null {
  const slug = identity(slugValue, 'project slug');
  const sessionId = identity(sessionIdValue, 'session id');
  const name = normalizeDisplayName(nameValue);
  const store = editableStore(filePath);
  const key = sessionKey(provider, slug, sessionId);
  if (name) store.sessions[key] = { name, updatedAt: Date.now() };
  else delete store.sessions[key];
  writeStore(store, filePath);
  return name;
}

export function deleteSessionDisplayName(
  provider: EngineKind,
  slugValue: unknown,
  sessionIdValue: unknown,
  filePath = DISPLAY_NAMES_FILE,
): void {
  const slug = identity(slugValue, 'project slug');
  const sessionId = identity(sessionIdValue, 'session id');
  const store = editableStore(filePath);
  const key = sessionKey(provider, slug, sessionId);
  if (!(key in store.sessions)) return;
  delete store.sessions[key];
  writeStore(store, filePath);
}

export function pruneDeletedProjectDisplayNames(
  provider: EngineKind,
  slugValue: unknown,
  sessionIds: readonly string[],
  removeProject: boolean,
  filePath = DISPLAY_NAMES_FILE,
): void {
  const slug = identity(slugValue, 'project slug');
  const store = editableStore(filePath);
  let changed = false;
  for (const sessionIdValue of sessionIds) {
    const sessionId = identity(sessionIdValue, 'session id');
    const key = sessionKey(provider, slug, sessionId);
    if (key in store.sessions) { delete store.sessions[key]; changed = true; }
  }
  if (removeProject) {
    const project = projectKey(provider, slug);
    if (project in store.projects) { delete store.projects[project]; changed = true; }
    const prefix = sessionKey(provider, slug, '');
    for (const key of Object.keys(store.sessions)) if (key.startsWith(prefix)) { delete store.sessions[key]; changed = true; }
  }
  if (!changed) return;
  writeStore(store, filePath);
}
