import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { cwdToSlug } from '@/lib/sessions';
import { setProjectDisplayName, setSessionDisplayName } from '@/lib/display-names';
import { captureCortexSessionMetadata } from '@/lib/session-metadata/store';
import type { ChatMessage, Conversation, ProjectSession } from '@/lib/types';
import type { AppAgUiInput, AppAgUiResult } from '@/lib/appstore/ag-ui/contract';
import { ENGINE_KINDS, type EngineKind } from '@/lib/engines/types';
import type { InstalledAppRecord } from './types';
import { INSTALLED_APPS_ROOT } from './paths';
import { INSTALLED_APP_CONVERSATION_PREFIX, isInstalledAppConversationSessionId } from './conversation-id';

const REFERENCES = path.join(INSTALLED_APPS_ROOT, 'conversations');
const LOCKS = path.join(INSTALLED_APPS_ROOT, 'conversation-locks');
const MAX_MESSAGES = 2048;
const MAX_RUN_IDS = 256;
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const LOCK_TIMEOUT_MS = 5_000;
const LOCK_STALE_MS = 2 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const APP_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface InstalledAppConversationReference {
  version: 1;
  appId: string;
  threadId: string;
  provider: EngineKind;
  sessionId: string;
  slug: string;
  cwd: string;
  projectName: string;
  title: string;
  transcriptPath: string;
  createdAt: string;
  updatedAt: string;
}

interface InstalledAppConversationFile extends InstalledAppConversationReference {
  conversation: Conversation;
  runIds: string[];
}

function stableUuid(value: string): string {
  const bytes = Buffer.from(crypto.createHash('sha256').update(value).digest().subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function atomicJson(file: string, value: unknown): void {
  ensurePrivateDirectory(path.dirname(file));
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${crypto.randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function ensurePrivateDirectory(directory: string): void {
  const parent = path.dirname(directory);
  if (parent !== directory && !fs.existsSync(parent)) ensurePrivateDirectory(parent);
  try {
    const stat = fs.lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`Installed app conversation path is not a private directory: ${directory}`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    fs.mkdirSync(directory, { mode: 0o700 });
  }
}

function ensureRuntimeDirectory(sourceProject: string): { sourceProject: string; cwd: string; directory: string } {
  if (!path.isAbsolute(sourceProject)) throw new Error('Installed app source project must be an absolute path.');
  const resolvedSource = fs.realpathSync(sourceProject);
  const sourceStat = fs.statSync(resolvedSource);
  if (!sourceStat.isDirectory()) throw new Error('Installed app source project is not a directory.');
  const cwd = path.join(resolvedSource, 'llmInvoke');
  ensurePrivateDirectory(cwd);
  const cortexDirectory = path.join(cwd, '.cortex');
  ensurePrivateDirectory(cortexDirectory);
  const directory = path.join(cortexDirectory, 'app-conversations');
  ensurePrivateDirectory(directory);
  return { sourceProject: resolvedSource, cwd, directory };
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function withConversationLock<T>(uuid: string, work: () => T | Promise<T>): Promise<T> {
  ensurePrivateDirectory(LOCKS);
  const lockPath = path.join(LOCKS, `${uuid}.lock`);
  const started = Date.now();
  let descriptor: number | null = null;
  while (descriptor === null) {
    try {
      descriptor = fs.openSync(lockPath, 'wx', 0o600);
      fs.writeFileSync(descriptor, `${JSON.stringify({ pid: process.pid, at: new Date().toISOString() })}\n`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      try {
        const stat = fs.lstatSync(lockPath);
        if (!stat.isFile() || stat.isSymbolicLink() || Date.now() - stat.mtimeMs > LOCK_STALE_MS) fs.rmSync(lockPath, { force: true });
      } catch { /* Another process may have released it between checks. */ }
      if (Date.now() - started >= LOCK_TIMEOUT_MS) throw new Error('Timed out while saving the installed app conversation.');
      await sleep(25);
    }
  }
  try {
    return await work();
  } finally {
    try { fs.closeSync(descriptor); } catch { /* Already closed by process teardown. */ }
    fs.rmSync(lockPath, { force: true });
  }
}

function textContent(message: Record<string, unknown>): string {
  if (typeof message.content === 'string') return message.content.trim();
  if (Array.isArray(message.content)) return message.content.flatMap((part: any) => part?.type === 'text' && typeof part.text === 'string' ? [part.text] : []).join('\n').trim();
  return '';
}

function latestUserMessage(input: AppAgUiInput): string {
  const messages = [...input.messages].reverse();
  const selected = messages.find((message) => message.role === 'user') || messages[0];
  return selected ? textContent(selected) : '';
}

export function installedAppConversationProjectName(sourceProject: string, appTitle: string): string {
  const folder = path.basename(sourceProject).replace(/[\s_-]*mini[\s_-]*app$/i, '').trim();
  const fallback = appTitle.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const base = (folder || fallback || 'Installed App').split(/\s+/).join('');
  return `${base}LLM`.slice(0, 120);
}

function readReference(file: string): InstalledAppConversationReference | null {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 256 * 1024) return null;
    const value = JSON.parse(fs.readFileSync(file, 'utf8')) as InstalledAppConversationReference;
    if (value?.version !== 1 || !APP_ID.test(value.appId || '') || !ENGINE_KINDS.includes(value.provider)
      || !isInstalledAppConversationSessionId(value.sessionId) || typeof value.threadId !== 'string' || !value.threadId || value.threadId.length > 256
      || typeof value.slug !== 'string' || !value.slug || value.slug.length > 8 * 1024
      || typeof value.cwd !== 'string' || !path.isAbsolute(value.cwd)
      || typeof value.transcriptPath !== 'string' || !path.isAbsolute(value.transcriptPath)
      || typeof value.projectName !== 'string' || !value.projectName || value.projectName.length > 120
      || typeof value.title !== 'string' || !value.title || value.title.length > 512
      || !Number.isFinite(Date.parse(value.createdAt)) || !Number.isFinite(Date.parse(value.updatedAt))) return null;
    const uuid = value.sessionId.slice(INSTALLED_APP_CONVERSATION_PREFIX.length);
    if (!UUID.test(uuid) || path.basename(file) !== `${uuid}.json`) return null;
    const expectedTranscript = path.join(value.cwd, '.cortex', 'app-conversations', `${uuid}.json`);
    return path.resolve(value.transcriptPath) === path.resolve(expectedTranscript) ? value : null;
  } catch { return null; }
}

function readConversationFile(file: string, reference?: InstalledAppConversationReference): InstalledAppConversationFile | null {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_FILE_BYTES) return null;
    const value = JSON.parse(fs.readFileSync(file, 'utf8')) as InstalledAppConversationFile;
    if (value?.version !== 1 || !Array.isArray(value.conversation?.messages) || value.conversation.messages.length > MAX_MESSAGES
      || value.conversation.messages.some((message) => !message || !['user', 'assistant'].includes(message.role) || typeof message.text !== 'string')
      || !Array.isArray(value.runIds) || value.runIds.length > MAX_RUN_IDS
      || value.runIds.some((runId) => typeof runId !== 'string' || !runId || runId.length > 256 || /[\0\r\n]/.test(runId))) return null;
    if (reference && (value.appId !== reference.appId || value.provider !== reference.provider || value.sessionId !== reference.sessionId
      || value.slug !== reference.slug || value.cwd !== reference.cwd || value.transcriptPath !== reference.transcriptPath)) return null;
    return value;
  } catch { return null; }
}

export function listInstalledAppConversationReferences(provider?: EngineKind): InstalledAppConversationReference[] {
  let files: string[] = [];
  try { files = fs.readdirSync(REFERENCES).filter((name) => name.endsWith('.json')); } catch { return []; }
  return files.flatMap((name) => {
    const reference = readReference(path.join(REFERENCES, name));
    return reference && readConversationFile(reference.transcriptPath, reference)
      && (!provider || reference.provider === provider) ? [reference] : [];
  }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function latestInstalledAppConversation(appId: string): InstalledAppConversationReference | null {
  return listInstalledAppConversationReferences().find((reference) => reference.appId === appId) ?? null;
}

export function readInstalledAppConversation(provider: EngineKind, slug: string, sessionId: string): InstalledAppConversationFile | null {
  const reference = listInstalledAppConversationReferences(provider).find((item) => item.slug === slug && item.sessionId === sessionId);
  return reference ? readConversationFile(reference.transcriptPath, reference) : null;
}

export function installedAppConversationProjects(provider: EngineKind): Array<{ slug: string; label: string; cwd: string; sessions: ProjectSession[] }> {
  const groups = new Map<string, { slug: string; label: string; cwd: string; sessions: ProjectSession[] }>();
  for (const reference of listInstalledAppConversationReferences(provider)) {
    const group = groups.get(reference.slug) || { slug: reference.slug, label: reference.projectName, cwd: reference.cwd, sessions: [] };
    group.sessions.push({ sessionId: reference.sessionId, title: reference.title, mtime: Date.parse(reference.updatedAt) || Date.now() });
    groups.set(reference.slug, group);
  }
  return [...groups.values()];
}

export async function recordInstalledAppConversation(input: {
  app: InstalledAppRecord;
  sourceProject: string;
  request: AppAgUiInput;
  result: AppAgUiResult;
}): Promise<InstalledAppConversationReference> {
  const provider = input.result.selection.provider;
  const identity = `${input.app.id}\0${provider}\0${input.request.threadId}`;
  const uuid = stableUuid(identity);
  // Serialize every conversation of one app, not only one thread. Besides
  // preventing lost app/provider/thread writes, this makes updatedAt a strict
  // app-wide order for the native "Open conversation" latest pointer.
  return withConversationLock(input.app.id, () => {
    const runtime = ensureRuntimeDirectory(input.sourceProject);
    const sessionId = `${INSTALLED_APP_CONVERSATION_PREFIX}${uuid}`;
    const cwd = runtime.cwd;
    const slug = cwdToSlug(cwd);
    const projectName = installedAppConversationProjectName(runtime.sourceProject, input.app.title);
    const transcriptPath = path.join(runtime.directory, `${uuid}.json`);
    const referencePath = path.join(REFERENCES, `${uuid}.json`);
    const existingReference = readReference(referencePath);
    const existing = existingReference && path.resolve(existingReference.transcriptPath) === path.resolve(transcriptPath)
      ? readConversationFile(transcriptPath, existingReference)
      : null;
    if (existing?.runIds.includes(input.request.runId)) return existingReference!;
    const latestUpdatedAt = latestInstalledAppConversation(input.app.id)?.updatedAt;
    const now = new Date(Math.max(Date.now(), (latestUpdatedAt ? Date.parse(latestUpdatedAt) : 0) + 1)).toISOString();
    const messages: ChatMessage[] = [...(existing?.conversation.messages || [])];
    const userText = latestUserMessage(input.request);
    if (userText) messages.push({ role: 'user', text: userText, timestamp: now });
    messages.push({
      role: 'assistant',
      text: input.result.text || '',
      model: input.result.selection.model,
      timestamp: now,
      ...(input.result.toolCalls.length ? { toolUses: input.result.toolCalls.map((call) => ({ name: call.name, input: call.arguments })) } : {}),
    });
    const reference: InstalledAppConversationReference = {
      version: 1, appId: input.app.id, threadId: input.request.threadId, provider,
      sessionId, slug, cwd, projectName, title: input.app.title, transcriptPath,
      createdAt: existingReference?.createdAt || now, updatedAt: now,
    };
    atomicJson(transcriptPath, {
      ...reference,
      runIds: [...(existing?.runIds || []), input.request.runId].slice(-MAX_RUN_IDS),
      conversation: { title: input.app.title, messages: messages.slice(-MAX_MESSAGES), revision: now },
    });
    atomicJson(referencePath, reference);
    captureCortexSessionMetadata({ provider, slug, sessionId, cwd, origin: { kind: 'create' } });
    try {
      setProjectDisplayName(provider, slug, projectName);
      setSessionDisplayName(provider, slug, sessionId, input.app.title);
    } catch {
      // The virtual engine record already carries both labels. A display-store
      // failure must not turn a completed and durably recorded model run into a retry.
    }
    return reference;
  });
}
