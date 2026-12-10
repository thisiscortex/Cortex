import { createHash } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { visibleSessionTitle } from './browser-memory';
import { attachChatChangeSummaries } from './chat-change-summary';
import {
  KIMI_CLI_HOME,
  KIMI_CLI_METADATA_FILE,
  KIMI_CLI_PROBE_CWD,
  KIMI_CLI_SESSIONS_DIR,
} from './paths';
import { cwdToSlug, parseAttachments } from './sessions';
import { normalizeTurnModel } from './turn-model';
import type { ReadSessionOptions } from './engines/types';
import type { ChatMessage, Conversation, Project, ProjectSession, ToolUse } from './types';
import { readCortexSessionMetadata } from './session-metadata/store';

const CACHE_TTL_MS = 10_000;
const MAX_CONVERSATIONS = 500;
const MAX_MESSAGES = 240;
const KIMI_PROBE_CWD = path.resolve(KIMI_CLI_PROBE_CWD);

interface KimiSessionEntry {
  sessionId: string;
  dir: string;
  wirePath: string;
  contextPath: string;
  statePath: string;
  cwd: string;
  slug: string;
  label: string;
  title: string | null;
  mtime: number;
}

export interface KimiSessionState {
  planMode: boolean;
  planSlug: string | null;
  title: string | null;
}

let entriesCache: { at: number; data: KimiSessionEntry[] } | null = null;
let projectsCache: { at: number; data: Project[] } | null = null;

export function invalidateKimiCaches(): void {
  entriesCache = null;
  projectsCache = null;
}

export function listKimiProjects(): Project[] {
  if (projectsCache && Date.now() - projectsCache.at < CACHE_TTL_MS) return projectsCache.data;
  const groups = new Map<string, Project>();
  for (const entry of listKimiSessionEntries()) {
    const project = groups.get(entry.slug) || { slug: entry.slug, label: entry.label, sessions: [] };
    const session: ProjectSession = {
      sessionId: entry.sessionId,
      title: entry.title || `Kimi ${entry.sessionId.slice(0, 8)}…`,
      mtime: entry.mtime,
    };
    project.sessions.push(session);
    groups.set(entry.slug, project);
  }
  const projects = Array.from(groups.values())
    .map((project) => ({ ...project, sessions: project.sessions.sort((a, b) => b.mtime - a.mtime) }))
    .sort((a, b) => (b.sessions[0]?.mtime || 0) - (a.sessions[0]?.mtime || 0));
  projectsCache = { at: Date.now(), data: projects };
  return projects;
}

export function readKimiSession(
  _slug: string,
  sessionId: string,
  options: ReadSessionOptions = {},
): Conversation {
  const entry = findKimiSessionEntry(sessionId);
  if (!entry) throw Object.assign(new Error('Not found'), { status: 404 });
  const transcript = readKimiTranscript(entry);
  const messages = options.full ? transcript : transcript.slice(-MAX_MESSAGES);
  return {
    title: entry.title || firstUserTitle(messages) || `Kimi ${entry.sessionId.slice(0, 8)}…`,
    messages: attachChatChangeSummaries(messages, { cwd: entry.cwd || os.homedir() }),
  };
}

export function cwdForKimiSession(sessionId: string): string | null {
  return findKimiSessionEntry(sessionId)?.cwd || null;
}

export function cwdForKimiProject(slug: string): string | null {
  const directories = new Set(
    listKimiSessionEntries()
      .filter((entry) => entry.slug === slug && path.isAbsolute(entry.cwd))
      .map((entry) => path.resolve(entry.cwd)),
  );
  return directories.size === 1 ? [...directories][0] : null;
}

export function getKimiSessionFilePath(_slug: string, sessionId: string): string | null {
  const entry = findKimiSessionEntry(sessionId);
  if (!entry) return null;
  return fs.existsSync(entry.wirePath) ? entry.wirePath : (fs.existsSync(entry.contextPath) ? entry.contextPath : null);
}

export function deleteKimiSession(_slug: string, sessionId: string): void {
  const entry = findKimiSessionEntry(sessionId);
  if (!entry) throw Object.assign(new Error('Not found'), { status: 404 });
  fs.rmSync(entry.dir, { recursive: true, force: true });
  invalidateKimiCaches();
}

export function getKimiSessionState(sessionId: string): KimiSessionState | null {
  const entry = findKimiSessionEntry(sessionId);
  if (!entry) return null;
  const state = readJson(entry.statePath);
  return {
    planMode: state?.plan_mode === true,
    planSlug: stringValue(state?.plan_slug) || null,
    title: visibleSessionTitle(state?.title) || null,
  };
}

export function readKimiPlan(sessionId: string): string {
  const state = getKimiSessionState(sessionId);
  if (!state?.planSlug) return '';
  try {
    return fs.readFileSync(path.join(KIMI_CLI_HOME, 'plans', `${state.planSlug}.md`), 'utf8').trim();
  } catch {
    return '';
  }
}

function findKimiSessionEntry(sessionId: string): KimiSessionEntry | null {
  return listKimiSessionEntries().find((entry) => entry.sessionId === sessionId) || null;
}

function listKimiSessionEntries(): KimiSessionEntry[] {
  if (entriesCache && Date.now() - entriesCache.at < CACHE_TTL_MS) return entriesCache.data;
  let workspaces: fs.Dirent[];
  try {
    workspaces = fs.readdirSync(KIMI_CLI_SESSIONS_DIR, { withFileTypes: true });
  } catch {
    entriesCache = { at: Date.now(), data: [] };
    return [];
  }

  const index = kimiWorkDirIndex();
  const entries: KimiSessionEntry[] = [];
  for (const workspace of workspaces) {
    if (!workspace.isDirectory()) continue;
    const workspaceCwd = index.get(workspace.name);
    const workspaceDir = path.join(KIMI_CLI_SESSIONS_DIR, workspace.name);
    let sessions: fs.Dirent[];
    try {
      sessions = fs.readdirSync(workspaceDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const session of sessions) {
      if (!session.isDirectory()) continue;
      const cwd = readCortexSessionMetadata({ provider: 'kimi', sessionId: session.name })?.cwd || workspaceCwd;
      if (!cwd || path.resolve(cwd) === KIMI_PROBE_CWD) continue;
      const dir = path.join(workspaceDir, session.name);
      const wirePath = path.join(dir, 'wire.jsonl');
      const contextPath = path.join(dir, 'context.jsonl');
      const statePath = path.join(dir, 'state.json');
      if (!fs.existsSync(wirePath) && !fs.existsSync(contextPath) && !fs.existsSync(statePath)) continue;
      const messages = readKimiTranscript({ wirePath, contextPath, cwd });
      const state = readJson(statePath);
      const mtime = newestMtime([wirePath, contextPath, statePath]);
      entries.push({
        sessionId: session.name,
        dir,
        wirePath,
        contextPath,
        statePath,
        cwd,
        slug: cwdToSlug(cwd),
        label: path.basename(cwd) || cwd,
        title: visibleSessionTitle(state?.title) || firstUserTitle(messages),
        mtime,
      });
    }
  }
  const data = entries.sort((a, b) => b.mtime - a.mtime).slice(0, MAX_CONVERSATIONS);
  entriesCache = { at: Date.now(), data };
  return data;
}

function kimiWorkDirIndex(): Map<string, string> {
  const meta = readJson(KIMI_CLI_METADATA_FILE);
  const index = new Map<string, string>();
  for (const workDir of Array.isArray(meta?.work_dirs) ? meta.work_dirs : []) {
    const cwd = stringValue(workDir?.path);
    if (!cwd) continue;
    const hash = createHash('md5').update(cwd, 'utf8').digest('hex');
    const kaos = stringValue(workDir?.kaos);
    index.set(hash, cwd);
    if (kaos) index.set(`${kaos}_${hash}`, cwd);
  }
  return index;
}

function readKimiTranscript(entry: Pick<KimiSessionEntry, 'wirePath' | 'contextPath' | 'cwd'>): ChatMessage[] {
  const wire = fs.existsSync(entry.wirePath) ? readTranscriptFile(entry.wirePath, entry.cwd, { preferWire: true }) : [];
  if (wire.length) return wire;
  return fs.existsSync(entry.contextPath)
    ? readTranscriptFile(entry.contextPath, entry.cwd, { preferWire: false })
    : [];
}

function readTranscriptFile(
  filePath: string,
  cwd: string,
  options: { preferWire: boolean },
): ChatMessage[] {
  let text: string;
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch {
    return [];
  }
  const entries = text.split(/\r?\n/).flatMap((line) => {
    if (!line.trim()) return [];
    try { return [JSON.parse(line)]; } catch { return []; }
  });

  const messages: ChatMessage[] = [];
  let pendingThinking = '';
  let currentModel = 'kimi-for-coding';
  let suppressPlanTurn = false;
  let suppressCompactionTurn = false;
  for (const entry of entries) {
    const role = entryRole(entry);
    const type = stringValue(entry?.type).toLowerCase();
    const timestamp = entry?.timestamp ?? entry?.created_at ?? entry?.updated_at;

    if (role.startsWith('_') || type.startsWith('_')) continue;

    if (isThinkingEntry(entry)) {
      const thought = textFromKimiValue(entry.summary ?? entry.content ?? entry.text ?? entry.data ?? entry.reasoning);
      if (thought) pendingThinking = [pendingThinking, thought].filter(Boolean).join('\n\n');
      continue;
    }

    const userText = visibleKimiUserText(entry);
    if (role === 'user' || type === 'user' || type === 'turnbegin' || type === 'turn_begin') {
      if (!userText) continue;
      if (/^\/plan(?:\s+\S+)?\s*$/i.test(userText)) {
        suppressPlanTurn = true;
        continue;
      }
      if (/^\/compact(?:\s|$)/i.test(userText)) {
        suppressCompactionTurn = true;
        continue;
      }
      suppressPlanTurn = false;
      suppressCompactionTurn = false;
      const parsed = parseAttachments(userText);
      if (!parsed.text && !parsed.images?.length && !parsed.files?.length) continue;
      messages.push({ role: 'user', text: parsed.text, images: parsed.images, files: parsed.files, timestamp });
      continue;
    }

    if (role === 'assistant' || type === 'assistant' || type === 'agent_message' || type === 'message') {
      if (suppressCompactionTurn) {
        suppressCompactionTurn = false;
        pendingThinking = '';
        continue;
      }
      if (suppressPlanTurn) {
        suppressPlanTurn = false;
        pendingThinking = '';
        continue;
      }
      const assistantText = textFromKimiValue(entry.content ?? entry.text ?? entry.message ?? entry.output ?? entry.data);
      const toolUses = kimiToolUses(entry.tool_calls ?? entry.toolCalls ?? entry.tools);
      const model = normalizeTurnModel(stringValue(entry.model_id) || stringValue(entry.modelId) || stringValue(entry.model)) || currentModel;
      currentModel = model;
      if (assistantText || pendingThinking || toolUses.length) {
        messages.push({
          role: 'assistant',
          text: assistantText,
          model,
          thinking: pendingThinking || undefined,
          toolUses: toolUses.length ? toolUses : undefined,
          timestamp,
        });
      }
      pendingThinking = '';
      continue;
    }

    if (type === 'tool_call' || type === 'tool_use' || type === 'tool') {
      if (suppressCompactionTurn) continue;
      if (suppressPlanTurn) continue;
      const toolUses = kimiToolUses([entry]);
      if (toolUses.length) {
        messages.push({
          role: 'assistant',
          text: '',
          model: currentModel,
          thinking: pendingThinking || undefined,
          toolUses,
          timestamp,
        });
        pendingThinking = '';
      }
    }
  }
  if (pendingThinking) messages.push({ role: 'assistant', text: '', model: currentModel, thinking: pendingThinking });
  return attachChatChangeSummaries(messages, { cwd });
}

function entryRole(entry: any): string {
  return stringValue(entry?.role).toLowerCase()
    || stringValue(entry?.source).toLowerCase()
    || stringValue(entry?.author).toLowerCase()
    || '';
}

function isThinkingEntry(entry: any): boolean {
  const role = entryRole(entry);
  const type = stringValue(entry?.type).toLowerCase() || stringValue(entry?.kind).toLowerCase();
  return role === 'reasoning'
    || type === 'reasoning'
    || type === 'thinking'
    || type === 'thought'
    || type === 'agent_thought'
    || type === 'agent_thought_chunk';
}

function visibleKimiUserText(entry: any): string {
  const raw = textFromKimiValue(entry?.user_input ?? entry?.input ?? entry?.content ?? entry?.text ?? entry?.message);
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^<system-reminder>\b/i.test(trimmed)) return '';
  if (/^<(?:user_info|system-reminder)\b/i.test(trimmed)) return '';
  const query = trimmed.match(/^<user_query>\s*([\s\S]*?)\s*<\/user_query>$/i);
  return (query?.[1] ?? trimmed).trim();
}

function kimiToolUses(value: unknown): ToolUse[] {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  return list.map((tool: any) => {
    const name = stringValue(tool?.name)
      || stringValue(tool?.tool_name)
      || stringValue(tool?.function?.name)
      || stringValue(tool?.title);
    if (!name) return null;
    const raw = tool?.arguments ?? tool?.input ?? tool?.function?.arguments ?? {};
    let input = raw;
    if (typeof raw === 'string') {
      try { input = JSON.parse(raw); } catch { input = raw ? { detail: raw } : {}; }
    }
    return { name, input };
  }).filter((tool): tool is ToolUse => !!tool);
}

function textFromKimiValue(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (!Array.isArray(value)) {
    return stringValue((value as any)?.text) || stringValue((value as any)?.content) || '';
  }
  return value.map((block: any) => {
    if (typeof block === 'string') return block;
    if (typeof block?.text === 'string') return block.text;
    if (typeof block?.content === 'string') return block.content;
    return '';
  }).filter(Boolean).join('\n').trim();
}

function firstUserTitle(messages: ChatMessage[]): string | null {
  const text = messages.find((message) => message.role === 'user' && message.text.trim())?.text.trim();
  if (!text) return null;
  return visibleSessionTitle(text).slice(0, 80);
}

function readJson(filePath: string): any | null {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { return null; }
}

function newestMtime(files: string[]): number {
  let newest = 0;
  for (const file of files) {
    try { newest = Math.max(newest, fs.statSync(file).mtimeMs); } catch { /* missing */ }
  }
  return newest || Date.now();
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}
