import { replyTitleText } from './selection-reply-format';
import { projectLabelForCwd } from '@/lib/project-label';
import crypto from 'crypto';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { stripBrowserMemory, visibleSessionTitle } from './browser-memory';
import { attachChatChangeSummaries } from './chat-change-summary';
import { chatMessageUsage } from './message-usage';
import { normalizeTurnModel } from './turn-model';
import type { ReadSessionOptions } from './engines/types';
import {
  ANTIGRAVITY_CLI_BRAIN_DIR,
  ANTIGRAVITY_CLI_CACHE_FILE,
  ANTIGRAVITY_CLI_CONVERSATIONS_DIR,
  ANTIGRAVITY_IDE_SESSIONS_DIR,
  ANTIGRAVITY_SESSIONS_DIR,
} from './paths';
import { cwdToSlug, parseAttachments } from './sessions';
import type { ChatMessage, Conversation, Project, ProjectSession, ToolUse } from './types';
import type { UsageTokenBuckets } from './usage/types';
import { readCortexSessionMetadata } from './session-metadata/store';
import { antigravityDatabaseCwd } from './session-metadata/antigravity';

const CACHE_TTL_MS = 10_000;
const MAX_CONVERSATIONS = 500;
const MAX_MESSAGES = 240;
const ANTIGRAVITY_GCM_KEY = Buffer.from('safeCodeiumworldKeYsecretBalloon', 'utf8');

// Read-only imported desktop-app / IDE transcripts are namespaced so the UI and
// readSession can tell them apart from resumable `agy` CLI conversations (whose
// session id is the bare conversation UUID that `--conversation` resumes).
const IMPORT_SESSION_PREFIX = 'import:';

interface AntigravityFileEntry {
  filePath: string;
  sessionId: string;
  source: 'agent' | 'ide';
  stat: fs.Stats;
}

interface AntigravityConversation {
  sessionId: string;
  source: 'agent' | 'ide' | 'cli';
  slug: string;
  label: string;
  cwd: string | null;
  title: string | null;
  mtime: number;
  messages: ChatMessage[];
}

interface AntigravityDbRow {
  idx: number;
  step_type: number;
  step_payload: Buffer | null;
}

let projectsCache: { at: number; data: Project[] } | null = null;
let filesCache: { at: number; data: AntigravityFileEntry[] } | null = null;
let DatabaseSync: any | null | undefined;

/** True for read-only imported desktop-app/IDE transcripts (not resumable). */
export function isAntigravityReadOnlySessionId(sessionId: string | undefined | null): boolean {
  return typeof sessionId === 'string' && sessionId.startsWith(IMPORT_SESSION_PREFIX);
}

export function invalidateAntigravityCaches(): void {
  projectsCache = null;
  filesCache = null;
}

export function listAntigravityProjects(): Project[] {
  if (projectsCache && Date.now() - projectsCache.at < CACHE_TTL_MS) return projectsCache.data;

  const groups = new Map<string, Project & { sessions: ProjectSession[] }>();
  for (const conversation of listAntigravityConversations()) {
    const existing = groups.get(conversation.slug) || {
      slug: conversation.slug,
      label: conversation.label,
      sessions: [],
    };
    existing.sessions.push({
      sessionId: conversation.sessionId,
      title: visibleSessionTitle(conversation.title) || defaultTitle(conversation),
      mtime: conversation.mtime,
    });
    groups.set(conversation.slug, existing);
  }

  const projects = Array.from(groups.values())
    .map((project) => ({ ...project, sessions: project.sessions.sort((a, b) => b.mtime - a.mtime) }))
    .sort((a, b) => b.sessions[0].mtime - a.sessions[0].mtime);
  projectsCache = { at: Date.now(), data: projects };
  return projects;
}

export function cwdForAntigravityProject(slug: string): string | null {
  const directories = new Set(
    listAntigravityConversations()
      .filter((conversation) => conversation.slug === slug && conversation.cwd && path.isAbsolute(conversation.cwd))
      .map((conversation) => path.resolve(conversation.cwd!)),
  );
  return directories.size === 1 ? [...directories][0] : null;
}

export function cwdForAntigravitySession(sessionId: string): string | null {
  if (isAntigravityReadOnlySessionId(sessionId)) {
    const conversation = findImportedConversation(sessionId.slice(IMPORT_SESSION_PREFIX.length));
    return conversation?.cwd && path.isAbsolute(conversation.cwd) ? path.resolve(conversation.cwd) : null;
  }
  const cwd = readCortexSessionMetadata({ provider: 'antigravity', sessionId })?.cwd || reverseCwdCache().get(sessionId)
    || (/^[A-Za-z0-9_-]+$/.test(sessionId) ? antigravityDatabaseCwd(path.join(ANTIGRAVITY_CLI_CONVERSATIONS_DIR, `${sessionId}.db`)) : null);
  return cwd && path.isAbsolute(cwd) ? path.resolve(cwd) : null;
}

export function readAntigravitySession(
  _slug: string,
  sessionId: string,
  options: ReadSessionOptions = {},
): Conversation {
  if (isAntigravityReadOnlySessionId(sessionId)) {
    const conversation = findImportedConversation(
      sessionId.slice(IMPORT_SESSION_PREFIX.length),
      options.full === true,
    );
    if (!conversation) throw Object.assign(new Error('Not found'), { status: 404 });
    return {
      title: visibleSessionTitle(conversation.title) || firstUserTitle(conversation.messages),
      messages: attachChatChangeSummaries(conversation.messages, { cwd: conversation.cwd || os.homedir() }),
    };
  }

  const conversation = readAgyConversation(sessionId, options.full === true);
  if (!conversation) throw Object.assign(new Error('Not found'), { status: 404 });
  return {
    title: visibleSessionTitle(conversation.title) || firstUserTitle(conversation.messages),
    messages: attachChatChangeSummaries(conversation.messages, { cwd: conversation.cwd || os.homedir() }),
  };
}

export function getAntigravitySessionFilePath(_slug: string, sessionId: string): string | null {
  if (isAntigravityReadOnlySessionId(sessionId)) {
    const rawId = sessionId.slice(IMPORT_SESSION_PREFIX.length);
    return listAntigravityFiles().find((candidate) => candidate.sessionId === rawId)?.filePath || null;
  }

  // Conversation ids are filesystem segments owned by agy. Reject separators
  // rather than letting an untrusted route parameter escape the brain root.
  if (!sessionId || path.basename(sessionId) !== sessionId || sessionId === '.' || sessionId === '..') return null;
  const transcriptPath = path.join(
    ANTIGRAVITY_CLI_BRAIN_DIR,
    sessionId,
    '.system_generated',
    'logs',
    'transcript.jsonl',
  );
  try {
    return fs.lstatSync(transcriptPath).isFile() ? transcriptPath : null;
  } catch {
    return null;
  }
}

function defaultTitle(c: AntigravityConversation): string {
  const shortId = c.sessionId.replace(IMPORT_SESSION_PREFIX, '').slice(0, 8);
  const kind = c.source === 'ide' ? 'IDE' : c.source === 'cli' ? 'Agent' : 'Agent';
  return `${kind} ${shortId}...`;
}

function listAntigravityConversations(): AntigravityConversation[] {
  return [
    ...listAgyConversations(),
    ...listAntigravityFiles()
      .map((entry) => parseImportedConversation(entry))
      .filter((conversation): conversation is AntigravityConversation => !!conversation),
  ];
}

// --- agy CLI conversations (resumable, clean JSONL transcript) ----------------

function listAgyConversations(): AntigravityConversation[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(ANTIGRAVITY_CLI_CONVERSATIONS_DIR, { withFileTypes: true });
  } catch {
    return [];
  }
  const cwdById = reverseCwdCache();
  const out: AntigravityConversation[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.db')) continue;
    const id = entry.name.replace(/\.db$/i, '');
    const conversation = buildAgyConversation(id, cwdById.get(id) || null);
    if (conversation) out.push(conversation);
  }
  return out.sort((a, b) => b.mtime - a.mtime).slice(0, MAX_CONVERSATIONS);
}

function readAgyConversation(id: string, full = false): AntigravityConversation | null {
  const cwd = reverseCwdCache().get(id) || null;
  return buildAgyConversation(id, cwd, full);
}

function buildAgyConversation(
  id: string,
  cwd: string | null,
  full = false,
): AntigravityConversation | null {
  cwd = readCortexSessionMetadata({ provider: 'antigravity', sessionId: id })?.cwd || cwd
    || antigravityDatabaseCwd(path.join(ANTIGRAVITY_CLI_CONVERSATIONS_DIR, `${id}.db`));
  const transcriptPath = path.join(ANTIGRAVITY_CLI_BRAIN_DIR, id, '.system_generated', 'logs', 'transcript.jsonl');
  const messages = readAgyTranscript(transcriptPath);
  let mtime = Date.now();
  try {
    mtime = fs.statSync(transcriptPath).mtimeMs;
  } catch {
    try {
      mtime = fs.statSync(path.join(ANTIGRAVITY_CLI_CONVERSATIONS_DIR, `${id}.db`)).mtimeMs;
    } catch {
      return null;
    }
  }
  const effectiveCwd = cwd || os.homedir();
  const project = projectForCwd(effectiveCwd, 'cli');
  return {
    sessionId: id,
    source: 'cli',
    slug: project.slug,
    label: project.label,
    cwd,
    title: firstUserTitle(messages),
    mtime,
    messages: full ? messages : messages.slice(-MAX_MESSAGES),
  };
}

export function readAgyTranscript(filePath: string): ChatMessage[] {
  let text: string;
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch {
    return [];
  }
  const messages: ChatMessage[] = [];
  // Keep the historical usage-pricing fallback, but do not expose it as the
  // turn's actual model until the transcript itself identifies it.
  let usageModel = 'Gemini 3.5 Flash (Medium)';
  let currentModel: string | undefined;
  let pendingInput = emptyAgyTokens();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let step: any;
    try {
      step = JSON.parse(line);
    } catch {
      continue;
    }
    const source = String(step.source || '');
    const type = String(step.type || '');
    const content = typeof step.content === 'string' ? step.content : '';
    const timestamp = typeof step.created_at === 'string' ? step.created_at : undefined;
    const stepModel = normalizeTurnModel(modelFromAgyStep(step, content));
    if (stepModel) {
      usageModel = stepModel;
      currentModel = stepModel;
    }
    const tokens = agyTokensForStep(step, content);

    if (type === 'USER_INPUT') {
      const userText = extractUserRequest(content);
      if (userText) pushMessage(messages, userMessage(userText, timestamp));
      addAgyTokens(pendingInput, tokens);
      continue;
    }
    if (source === 'MODEL') {
      if (isAgyToolType(type)) {
        const tool = agyToolUse(type, content);
        if (tool) {
          const usageTokens = takeAgyUsageTokens(pendingInput, tokens);
          pushMessage(messages, {
            role: 'assistant',
            text: '',
            model: currentModel,
            toolUses: [tool],
            usage: agyTokenCount(usageTokens) ? chatMessageUsage(usageModel, usageTokens, { estimated: true }) : undefined,
            timestamp,
          });
        }
        continue;
      }
      if (content.trim()) {
        const usageTokens = takeAgyUsageTokens(pendingInput, tokens);
        pushMessage(messages, {
          role: 'assistant',
          text: content.trim(),
          model: currentModel,
          usage: agyTokenCount(usageTokens) ? chatMessageUsage(usageModel, usageTokens, { estimated: true }) : undefined,
          timestamp,
        });
      }
    } else {
      addAgyTokens(pendingInput, tokens);
    }
    // SYSTEM / CHECKPOINT / CONVERSATION_HISTORY / SYSTEM_MESSAGE etc. are internal — skip.
  }
  return messages;
}

function emptyAgyTokens(): UsageTokenBuckets {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 };
}

function addAgyTokens(target: UsageTokenBuckets, source: UsageTokenBuckets): void {
  target.input += source.input;
  target.output += source.output;
  target.cacheRead += source.cacheRead;
  target.cacheWrite5m += source.cacheWrite5m;
  target.cacheWrite1h += source.cacheWrite1h;
}

function takeAgyUsageTokens(pendingInput: UsageTokenBuckets, current: UsageTokenBuckets): UsageTokenBuckets {
  const tokens = { ...pendingInput };
  addAgyTokens(tokens, current);
  pendingInput.input = 0;
  pendingInput.output = 0;
  pendingInput.cacheRead = 0;
  pendingInput.cacheWrite5m = 0;
  pendingInput.cacheWrite1h = 0;
  return tokens;
}

function agyTokensForStep(step: any, content: string): UsageTokenBuckets {
  const count = estimateAgyTokens(content);
  const source = String(step.source || '').toUpperCase();
  const type = String(step.type || '').toUpperCase();
  const modelOutput = source === 'MODEL' && (type === 'PLANNER_RESPONSE' || type === 'ASSISTANT_RESPONSE' || type === 'MODEL_OUTPUT');
  return {
    input: modelOutput ? 0 : count,
    output: modelOutput ? count : 0,
    cacheRead: 0,
    cacheWrite5m: 0,
    cacheWrite1h: 0,
  };
}

function estimateAgyTokens(content: string): number {
  const clean = content.trim();
  if (!clean) return 0;
  return Math.max(1, Math.ceil(clean.length / 4));
}

function agyTokenCount(tokens: UsageTokenBuckets): number {
  return tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite5m + tokens.cacheWrite1h;
}

function modelFromAgyStep(step: any, content: string): string | null {
  const direct =
    stringValue(step.model) ||
    stringValue(step.model_id) ||
    stringValue(step.modelId) ||
    stringValue(step.model_label);
  if (direct) return direct;

  const setting = content.match(/setting `Model Selection` from [\s\S]*? to ([\s\S]*?)(?:\. No need|\. If reporting|<\/USER_SETTINGS_CHANGE>|\n)/);
  if (setting?.[1]?.trim()) return setting[1].trim();

  const logModel = content.match(/selected model override to backend: label="([^"]+)"/i);
  if (logModel?.[1]?.trim()) return logModel[1].trim();
  return null;
}

function extractUserRequest(content: string): string {
  const match = content.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
  const body = match ? match[1] : content.replace(/<(ADDITIONAL_METADATA|USER_SETTINGS_CHANGE|SYSTEM_MESSAGE)>[\s\S]*?<\/\1>/gi, '');
  return stripBrowserMemory(body);
}

function isAgyToolType(type: string): boolean {
  return /TOOL|ACTION|COMMAND|EDIT|WRITE|SEARCH/i.test(type) && type !== 'PLANNER_RESPONSE';
}

function agyToolUse(type: string, content: string): ToolUse | null {
  const name = type.toLowerCase();
  let input: unknown = content;
  try {
    input = JSON.parse(content);
  } catch {
    input = content ? { detail: content.slice(0, 2000) } : {};
  }
  return { name, input };
}

function reverseCwdCache(): Map<string, string> {
  const map = new Map<string, string>();
  try {
    const parsed = JSON.parse(fs.readFileSync(ANTIGRAVITY_CLI_CACHE_FILE, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      for (const [cwd, id] of Object.entries(parsed as Record<string, string>)) {
        if (typeof id === 'string') map.set(id, cwd);
      }
    }
  } catch {
    // no cache
  }
  return map;
}

// --- imported desktop-app / IDE transcripts (read-only) -----------------------

function findImportedConversation(rawId: string, full = false): AntigravityConversation | null {
  const entry = listAntigravityFiles().find((candidate) => candidate.sessionId === rawId);
  return entry ? parseImportedConversation(entry, full) : null;
}

function listAntigravityFiles(): AntigravityFileEntry[] {
  if (filesCache && Date.now() - filesCache.at < CACHE_TTL_MS) return filesCache.data;
  const files = [
    ...conversationFiles(ANTIGRAVITY_SESSIONS_DIR, 'agent' as const),
    ...conversationFiles(ANTIGRAVITY_IDE_SESSIONS_DIR, 'ide' as const),
  ]
    .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)
    .slice(0, MAX_CONVERSATIONS);
  filesCache = { at: Date.now(), data: files };
  return files;
}

function conversationFiles(dir: string, source: 'agent' | 'ide'): AntigravityFileEntry[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isFile() && /\.(?:db|pb)$/i.test(entry.name))
    .map((entry) => {
      const filePath = path.join(dir, entry.name);
      try {
        return {
          filePath,
          source,
          sessionId: entry.name.replace(/\.(?:db|pb)$/i, ''),
          stat: fs.statSync(filePath),
        };
      } catch {
        return null;
      }
    })
    .filter((entry): entry is AntigravityFileEntry => !!entry && !!entry.sessionId);
}

function parseImportedConversation(
  entry: AntigravityFileEntry,
  full = false,
): AntigravityConversation | null {
  const parsed = entry.filePath.endsWith('.db')
    ? parseDbConversation(entry.filePath, entry.stat)
    : parsePbConversation(entry.filePath, entry.stat);
  if (!parsed) return null;

  const sourceCwd = readCortexSessionMetadata({ provider: 'antigravity', sessionId: `${IMPORT_SESSION_PREFIX}${entry.sessionId}` })?.cwd
    || antigravityDatabaseCwd(entry.filePath) || parsed.cwd;
  const cwd = sourceCwd || os.homedir();
  const project = projectForCwd(cwd, entry.source);
  const title = visibleSessionTitle(parsed.title) || firstUserTitle(parsed.messages) || entry.sessionId.slice(0, 8) + '...';
  return {
    sessionId: `${IMPORT_SESSION_PREFIX}${entry.sessionId}`,
    source: entry.source,
    slug: project.slug,
    label: project.label,
    cwd: sourceCwd,
    title,
    mtime: entry.stat.mtimeMs,
    messages: full ? parsed.messages : parsed.messages.slice(0, MAX_MESSAGES),
  };
}

function parseDbConversation(filePath: string, stat: fs.Stats): { cwd: string | null; title: string | null; messages: ChatMessage[] } | null {
  try {
    const rows = readDbRows(filePath);
    if (!rows) return fallbackConversationFromBuffer(readFileBuffer(filePath), stat);
    const messages: ChatMessage[] = [];
    let cwd: string | null = null;
    let title: string | null = null;

    for (const row of rows) {
      const payload = row.step_payload;
      if (!payload?.length) continue;
      const strings = readableStrings(payload);
      cwd ||= cwdFromStrings(strings);
      const timestamp = stat.mtimeMs + Number(row.idx || 0);

      if (row.step_type === 14) {
        const text = bestUserText(strings);
        if (text) {
          pushMessage(messages, userMessage(text, timestamp));
          title ||= firstLine(text, 80);
        }
        continue;
      }

      if (row.step_type === 15 || row.step_type === 23) {
        const text = bestAssistantText(strings, messages);
        const tool = toolUseFromStrings(strings);
        if (text || tool) pushMessage(messages, { role: 'assistant', text: text || '', toolUses: tool ? [tool] : undefined, timestamp });
      }
    }

    return { cwd, title, messages };
  } catch {
    return fallbackConversationFromBuffer(readFileBuffer(filePath), stat);
  }
}

function readDbRows(filePath: string): AntigravityDbRow[] | null {
  return readDbRowsWithSqliteCli(filePath) || readDbRowsWithNodeSqlite(filePath);
}

function readDbRowsWithSqliteCli(filePath: string): AntigravityDbRow[] | null {
  try {
    const out = execFileSync(
      'sqlite3',
      ['-readonly', '-json', filePath, 'select idx, step_type, hex(step_payload) as payload_hex from steps order by idx'],
      { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024, timeout: 10_000 },
    );
    const rows = JSON.parse(out || '[]') as Array<{ idx?: unknown; step_type?: unknown; payload_hex?: unknown }>;
    if (!Array.isArray(rows)) return null;
    return rows.map((row) => ({
      idx: typeof row.idx === 'number' ? row.idx : Number(row.idx) || 0,
      step_type: typeof row.step_type === 'number' ? row.step_type : Number(row.step_type) || 0,
      step_payload: typeof row.payload_hex === 'string' && row.payload_hex ? Buffer.from(row.payload_hex, 'hex') : null,
    }));
  } catch {
    return null;
  }
}

function readDbRowsWithNodeSqlite(filePath: string): AntigravityDbRow[] | null {
  const DB = sqliteDatabaseSync();
  if (!DB) return null;

  let db: any;
  try {
    db = new DB(filePath, { readOnly: true });
    const rows = db.prepare('select idx, step_type, step_payload from steps order by idx').all() as Array<{
      idx: number;
      step_type: number;
      step_payload: Uint8Array | Buffer | null;
    }>;
    return rows.map((row) => ({
      idx: row.idx,
      step_type: row.step_type,
      step_payload: row.step_payload ? Buffer.from(row.step_payload) : null,
    }));
  } catch {
    return null;
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
}

function parsePbConversation(filePath: string, stat: fs.Stats): { cwd: string | null; title: string | null; messages: ChatMessage[] } | null {
  const encrypted = readFileBuffer(filePath);
  if (!encrypted) return null;
  let plaintext: Buffer;
  try {
    plaintext = decryptAntigravityPb(encrypted);
  } catch {
    return fallbackConversationFromBuffer(encrypted, stat);
  }
  return fallbackConversationFromBuffer(plaintext, stat);
}

function fallbackConversationFromBuffer(buffer: Buffer | null, stat: fs.Stats): { cwd: string | null; title: string | null; messages: ChatMessage[] } | null {
  if (!buffer?.length) return null;
  const strings = readableStrings(buffer);
  const messages: ChatMessage[] = [];
  const cwd = cwdFromStrings(strings);
  const user = bestUserText(strings);
  if (user) pushMessage(messages, userMessage(user, stat.mtimeMs));

  for (const text of assistantTexts(strings, messages).slice(0, 80)) {
    pushMessage(messages, { role: 'assistant', text, timestamp: stat.mtimeMs });
  }

  if (!messages.length) return null;
  return { cwd, title: user ? firstLine(user, 80) : null, messages };
}

function sqliteDatabaseSync(): any | null {
  if (DatabaseSync !== undefined) return DatabaseSync;
  try {
    // node:sqlite is experimental in Node 22, but avoids adding a native package.
    // Hide this fallback from Next's bundler so the module is not loaded unless
    // the sqlite3 CLI path is unavailable at runtime.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    DatabaseSync = (eval('require') as typeof require)('node:' + 'sqlite').DatabaseSync;
  } catch {
    DatabaseSync = null;
  }
  return DatabaseSync;
}

function decryptAntigravityPb(buffer: Buffer): Buffer {
  if (buffer.length < 29) throw new Error('Antigravity protobuf is too small to decrypt');
  const iv = buffer.subarray(0, 12);
  const tag = buffer.subarray(buffer.length - 16);
  const ciphertext = buffer.subarray(12, buffer.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', ANTIGRAVITY_GCM_KEY, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

function readFileBuffer(filePath: string): Buffer | null {
  try {
    return fs.readFileSync(filePath);
  } catch {
    return null;
  }
}

function readableStrings(buffer: Buffer): string[] {
  const out: string[] = [];
  let chunk: number[] = [];
  const flush = () => {
    if (chunk.length >= 8) {
      const cleaned = cleanString(Buffer.from(chunk).toString('utf8'));
      if (cleaned) out.push(cleaned);
    }
    chunk = [];
  };

  for (const byte of buffer) {
    if (byte === 9 || byte === 10 || byte === 13 || (byte >= 32 && byte <= 126)) chunk.push(byte);
    else flush();
  }
  flush();
  return dedupeStrings(out).filter((text) => !isJunkString(text));
}

function cleanString(value: string): string {
  let text = value
    .replace(/\r/g, '')
    .replace(/\0/g, '')
    .trim();
  const contentStart = text.search(/\b(?:I will|I can|I found|Here is|Here are|Sorry|Okay|Based on|The |This |To |We |As |Generating|Auditing|can you|please|help me|hey)\b/i);
  if (contentStart > 0 && contentStart < 8) text = text.slice(contentStart).trim();
  text = text
    .replace(/2\(bot-[\s\S]*$/i, '')
    .replace(/`$/, '')
    .replace(/^["'`]+|["'`]+$/g, '')
    .trim();
  return text;
}

function isJunkString(text: string): boolean {
  if (text.length < 8) return true;
  if (/^[0-9a-f-]{16,}$/i.test(text)) return true;
  if (/^\$?[0-9a-f-]{20,}$/i.test(text)) return true;
  if (/^-?\d{6,}/.test(text)) return true;
  if (/^B!\n\tsessionID$/.test(text)) return true;
  if (/^(?:read_url|command|execute_url|\$?mcp)\(/.test(text)) return true;
  if (/^[a-z0-9_-]{8,12}$/i.test(text)) return true;
  return false;
}

function bestUserText(strings: string[]): string {
  const candidates = strings
    .map(cleanUserText)
    .filter(isReadableContent)
    .filter((text) => !isToolLikeText(text))
    .filter((text) => !isAssistantLikeText(text))
    .sort((a, b) => scoreUserText(b) - scoreUserText(a));
  return candidates[0] || '';
}

function cleanUserText(text: string): string {
  return text
    .replace(/^# Conversation History[\s\S]*$/i, '')
    .replace(/^L\n\$/i, '')
    .replace(/^[A-Z]?\n?[A-Z]?/, (prefix) => (prefix.length <= 2 && !/\s/.test(prefix) ? '' : prefix))
    .trim();
}

function scoreUserText(text: string): number {
  let score = Math.min(text.length, 1000);
  if (/\bplease\b|\bhelp\b|\bcan you\b|\bI want\b/i.test(text)) score += 500;
  if (/https?:\/\//i.test(text)) score += 40;
  if (/^# Conversation History/i.test(text)) score -= 1000;
  return score;
}

function bestAssistantText(strings: string[], messages: ChatMessage[]): string {
  return assistantTexts(strings, messages)[0] || '';
}

function assistantTexts(strings: string[], messages: ChatMessage[]): string[] {
  const previousUserText = messages.filter((m) => m.role === 'user').at(-1)?.text || '';
  return dedupeStrings(
    strings
      .map(cleanAssistantText)
      .filter(isReadableContent)
      .filter((text) => !isToolLikeText(text))
      .filter((text) => isAssistantLikeText(text))
      .filter((text) => !previousUserText || !samePrefix(text, previousUserText)),
  ).sort((a, b) => scoreAssistantText(b) - scoreAssistantText(a));
}

function cleanAssistantText(text: string): string {
  return text
    .replace(/^[A-Za-z~}_\-"']{1,3}(?=I will|Here|Sorry|Okay|Based|The|This|As|Generating|Auditing)/, '')
    .replace(/2\(bot-[\s\S]*$/i, '')
    .replace(/`$/, '')
    .trim();
}

function isReadableContent(text: string): boolean {
  if (text.length < 12) return false;
  if (!/[A-Za-z]/.test(text)) return false;
  if (!/\s/.test(text)) return false;
  if (text.startsWith('{') || text.startsWith('[')) return false;
  if (/^file:\/\//i.test(text)) return false;
  if (/^[A-Za-z_]+$/.test(text)) return false;
  const alnum = (text.match(/[A-Za-z0-9]/g) || []).length;
  return alnum / Math.max(text.length, 1) > 0.35;
}

function isAssistantLikeText(text: string): boolean {
  return /\b(?:I will|I found|I can|Here is|Here are|Sorry|Okay|Based on|This|The|To |We need|Generating|Auditing|As IDE feedback)\b/i.test(text);
}

function isToolLikeText(text: string): boolean {
  return (
    text.startsWith('{') ||
    /^file:\/\//i.test(text) ||
    /\b(?:toolAction|toolSummary|DirectoryPath|AbsolutePath|SearchPath)\b/.test(text) ||
    /^(?:list_dir|view_file|grep_search|run_command|write_file|replace_file|read_file|edit_file)$/.test(text)
  );
}

function scoreAssistantText(text: string): number {
  let score = Math.min(text.length, 2000);
  if (/^I will\b/i.test(text)) score += 400;
  if (/^Here (?:is|are)\b/i.test(text)) score += 500;
  if (/^Sorry\b/i.test(text)) score += 500;
  if (/^As IDE feedback\b/i.test(text)) score -= 800;
  if (text.length > 5000) score -= 500;
  return score;
}

function toolUseFromStrings(strings: string[]): ToolUse | null {
  const jsonString = strings.find((text) => text.startsWith('{') && /"(?:toolAction|toolSummary|DirectoryPath|AbsolutePath|SearchPath)"/.test(text));
  if (!jsonString) return null;
  const input = parseJsonPrefix(jsonString);
  if (!input) return null;
  const name = strings.find((text) => /^[a-z][a-z0-9_]{2,40}$/.test(text) && !isJunkString(text)) || 'tool';
  return { name, input };
}

function parseJsonPrefix(text: string): unknown | null {
  const end = text.lastIndexOf('}');
  if (end < 0) return null;
  try {
    return JSON.parse(text.slice(0, end + 1));
  } catch {
    return null;
  }
}

function cwdFromStrings(strings: string[]): string | null {
  for (const text of strings) {
    const parsed = parseJsonPrefix(text);
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      const direct = stringValue(obj.DirectoryPath) || stringValue(obj.SearchPath);
      if (direct && path.isAbsolute(direct)) return direct;
      const file = stringValue(obj.AbsolutePath);
      if (file && path.isAbsolute(file)) return dirForPath(file);
    }
    const fileUrl = text.match(/file:\/\/([^\s)"'<>]+)/)?.[1];
    if (fileUrl) {
      try {
        const decoded = decodeURIComponent(fileUrl);
        if (path.isAbsolute(decoded)) return dirForPath(decoded);
      } catch {
        // Ignore malformed URLs.
      }
    }
  }
  return null;
}

function dirForPath(value: string): string {
  if (/\.[A-Za-z0-9]{1,8}$/.test(path.basename(value))) return path.dirname(value);
  return value;
}

function projectForCwd(cwd: string, source: 'agent' | 'ide' | 'cli'): { slug: string; label: string } {
  const slug = cwd ? cwdToSlug(cwd) : `antigravity-${source}`;
  const label = cwd ? projectLabelForCwd(cwd) : source === 'ide' ? 'Antigravity IDE' : 'Antigravity';
  return { slug, label };
}

function userMessage(text: string, timestamp: string | number | undefined): ChatMessage {
  const parsed = parseAttachments(text);
  return { role: 'user', text: parsed.text, images: parsed.images, files: parsed.files, timestamp };
}

function pushMessage(messages: ChatMessage[], message: ChatMessage): void {
  if (!message.text && !message.toolUses?.length && !message.images?.length && !message.files?.length) return;
  const previous = messages[messages.length - 1];
  if (previous && previous.role === message.role && samePrefix(previous.text, message.text)) {
    if (!previous.toolUses?.length && message.toolUses?.length) previous.toolUses = message.toolUses;
    return;
  }
  messages.push(message);
}

function samePrefix(a: string, b: string): boolean {
  const left = a.trim();
  const right = b.trim();
  if (!left || !right) return false;
  return left === right || left.startsWith(right.slice(0, 80)) || right.startsWith(left.slice(0, 80));
}

function firstUserTitle(messages: ChatMessage[]): string | null {
  const text = messages.find((message) => message.role === 'user' && message.text)?.text;
  return text ? firstLine(text, 80) : null;
}

function firstLine(value: string, max: number): string {
  const line = replyTitleText(value).replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 3)}...` : line;
}

function dedupeStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const key = value.trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

function stringValue(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}
