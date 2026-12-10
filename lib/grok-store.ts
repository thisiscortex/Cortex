import { replyTitleText } from './selection-reply-format';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { visibleSessionTitle } from './browser-memory';
import { attachChatChangeSummaries } from './chat-change-summary';
import { chatMessageUsage } from './message-usage';
import { GROK_CLI_SESSIONS_DIR } from './paths';
import { cwdToSlug, parseAttachments } from './sessions';
import { normalizeTurnModel } from './turn-model';
import type { ReadSessionOptions } from './engines/types';
import type { ChatMessage, Conversation, Project, ProjectSession, ToolUse } from './types';
import { readCortexSessionMetadata } from './session-metadata/store';

const CACHE_TTL_MS = 10_000;
const MAX_CONVERSATIONS = 500;
const MAX_MESSAGES = 240;

interface GrokSessionEntry {
  sessionId: string;
  dir: string;
  transcriptPath: string;
  cwd: string;
  slug: string;
  label: string;
  title: string | null;
  mtime: number;
  model: string;
}

let entriesCache: { at: number; data: GrokSessionEntry[] } | null = null;
let projectsCache: { at: number; data: Project[] } | null = null;

export function invalidateGrokCaches(): void {
  entriesCache = null;
  projectsCache = null;
}

export function listGrokProjects(): Project[] {
  if (projectsCache && Date.now() - projectsCache.at < CACHE_TTL_MS) return projectsCache.data;
  const groups = new Map<string, Project>();
  for (const entry of listGrokSessionEntries()) {
    const project = groups.get(entry.slug) || { slug: entry.slug, label: entry.label, sessions: [] };
    const session: ProjectSession = {
      sessionId: entry.sessionId,
      title: entry.title || firstUserTitle(readGrokTranscript(entry.transcriptPath, entry.model)) || `Grok ${entry.sessionId.slice(0, 8)}…`,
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

export function readGrokSession(
  _slug: string,
  sessionId: string,
  options: ReadSessionOptions = {},
): Conversation {
  const entry = findGrokSessionEntry(sessionId);
  if (!entry) throw Object.assign(new Error('Not found'), { status: 404 });
  const transcript = readGrokTranscript(entry.transcriptPath, entry.model);
  const messages = options.full ? transcript : transcript.slice(-MAX_MESSAGES);
  return {
    title: entry.title || firstUserTitle(messages),
    messages: attachChatChangeSummaries(messages, { cwd: entry.cwd || os.homedir() }),
  };
}

export function cwdForGrokSession(sessionId: string): string | null {
  return findGrokSessionEntry(sessionId)?.cwd || null;
}

export function cwdForGrokProject(slug: string): string | null {
  const directories = new Set(
    listGrokSessionEntries()
      .filter((entry) => entry.slug === slug && path.isAbsolute(entry.cwd))
      .map((entry) => path.resolve(entry.cwd)),
  );
  return directories.size === 1 ? [...directories][0] : null;
}

export function getGrokSessionFilePath(_slug: string, sessionId: string): string | null {
  return findGrokSessionEntry(sessionId)?.transcriptPath || null;
}

export function deleteGrokSession(_slug: string, sessionId: string): void {
  const entry = findGrokSessionEntry(sessionId);
  if (!entry) throw Object.assign(new Error('Not found'), { status: 404 });
  fs.rmSync(entry.dir, { recursive: true, force: true });
  invalidateGrokCaches();
}

function findGrokSessionEntry(sessionId: string): GrokSessionEntry | null {
  return listGrokSessionEntries().find((entry) => entry.sessionId === sessionId) || null;
}

function listGrokSessionEntries(): GrokSessionEntry[] {
  if (entriesCache && Date.now() - entriesCache.at < CACHE_TTL_MS) return entriesCache.data;
  let workspaces: fs.Dirent[];
  try {
    workspaces = fs.readdirSync(GROK_CLI_SESSIONS_DIR, { withFileTypes: true });
  } catch {
    entriesCache = { at: Date.now(), data: [] };
    return [];
  }

  const entries: GrokSessionEntry[] = [];
  for (const workspace of workspaces) {
    if (!workspace.isDirectory()) continue;
    const workspaceDir = path.join(GROK_CLI_SESSIONS_DIR, workspace.name);
    let sessions: fs.Dirent[];
    try {
      sessions = fs.readdirSync(workspaceDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const session of sessions) {
      if (!session.isDirectory()) continue;
      const dir = path.join(workspaceDir, session.name);
      const transcriptPath = path.join(dir, 'chat_history.jsonl');
      const summaryPath = path.join(dir, 'summary.json');
      const summary = readJson(summaryPath);
      if (!summary && !fs.existsSync(transcriptPath)) continue;
      const sessionId = stringValue(summary?.info?.id) || session.name;
      const cwd = readCortexSessionMetadata({ provider: 'grok', sessionId })?.cwd
        || stringValue(summary?.info?.cwd) || decodeWorkspaceName(workspace.name) || os.homedir();
      const updated = Date.parse(stringValue(summary?.updated_at) || '');
      const mtime = Number.isFinite(updated) ? updated : newestMtime([transcriptPath, summaryPath]);
      entries.push({
        sessionId,
        dir,
        transcriptPath,
        cwd,
        slug: cwdToSlug(cwd),
        label: path.basename(cwd) || cwd,
        title: visibleSessionTitle(summary?.session_summary) || null,
        mtime,
        model: stringValue(summary?.current_model_id) || 'grok-build',
      });
    }
  }
  const data = entries.sort((a, b) => b.mtime - a.mtime).slice(0, MAX_CONVERSATIONS);
  entriesCache = { at: Date.now(), data };
  return data;
}

export function readGrokTranscript(filePath: string, fallbackModel = 'grok-build'): ChatMessage[] {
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
  let planText = '';
  try { planText = fs.readFileSync(path.join(path.dirname(filePath), 'plan.md'), 'utf8').trim(); } catch { /* no plan */ }
  const lastPlanExit = planText
    ? entries.findLastIndex((entry: any) => {
      if (stringValue(entry?.type).toLowerCase() !== 'assistant') return false;
      return grokToolUses(entry.tool_calls || entry.toolCalls).some((tool) => tool.name === 'exit_plan_mode');
    })
    : -1;

  const messages: ChatMessage[] = [];
  let pendingThinking = '';
  let currentModel = normalizeTurnModel(fallbackModel) || 'grok-build';
  let suppressCompactionTurn = false;
  for (const [entryIndex, entry] of entries.entries()) {
    const type = stringValue(entry?.type).toLowerCase();
    const timestamp = entry?.timestamp ?? entry?.created_at;
    if (type === 'reasoning' || type === 'thought' || type === 'thinking') {
      const thought = textFromGrokContent(entry.summary || entry.content || entry.data);
      if (thought) pendingThinking = [pendingThinking, thought].filter(Boolean).join('\n\n');
      continue;
    }
    if (type === 'user') {
      const raw = textFromGrokContent(entry.content);
      const visible = visibleGrokUserText(entry, raw);
      if (!visible) continue;
      if (/^\/compact(?:\s|$)/i.test(visible)) {
        suppressCompactionTurn = true;
        continue;
      }
      suppressCompactionTurn = false;
      const parsed = parseAttachments(visible);
      if (!parsed.text && !parsed.images?.length && !parsed.files?.length) continue;
      messages.push({ role: 'user', text: parsed.text, images: parsed.images, files: parsed.files, timestamp });
      continue;
    }
    if (type === 'assistant') {
      if (suppressCompactionTurn) {
        suppressCompactionTurn = false;
        pendingThinking = '';
        continue;
      }
      const assistantText = textFromGrokContent(entry.content) || (entryIndex === lastPlanExit ? planText : '');
      const toolUses = grokToolUses(entry.tool_calls || entry.toolCalls);
      const model = normalizeTurnModel(stringValue(entry.model_id))
        || normalizeTurnModel(stringValue(entry.model))
        || currentModel;
      currentModel = model;
      const usage = grokUsage(entry.usage);
      if (assistantText || pendingThinking || toolUses.length) {
        messages.push({
          role: 'assistant',
          text: assistantText,
          model,
          thinking: pendingThinking || undefined,
          toolUses: toolUses.length ? toolUses : undefined,
          usage: usage ? chatMessageUsage(model, usage) : undefined,
          timestamp,
        });
      }
      pendingThinking = '';
      continue;
    }
    if (type === 'tool_call' || type === 'tool_use' || type === 'backend_tool_call') {
      if (suppressCompactionTurn) continue;
      const toolUses = grokToolUses([entry]);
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
    // tool_result/system/checkpoint entries are context for Grok, not user-visible bubbles.
  }
  if (pendingThinking) messages.push({ role: 'assistant', text: '', model: currentModel, thinking: pendingThinking });
  return messages;
}

function visibleGrokUserText(entry: any, raw: string): string {
  if (!raw || stringValue(entry?.synthetic_reason)) return '';
  const trimmed = raw.trim();

  // Grok persists its injected environment and reminder records with the user
  // role. They are model context, not messages authored by the user.
  if (/^<(?:user_info|system-reminder)\b/i.test(trimmed)) return '';

  // Actual prompts are wrapped in <user_query>. Unwrap before the shared
  // attachment/runtime-memory sanitizer so only the typed prompt is displayed.
  const query = trimmed.match(/^<user_query>\s*([\s\S]*?)\s*<\/user_query>$/i);
  return (query?.[1] ?? trimmed).replace(/^\/plan(?:\s+|$)/i, '').trim();
}

function grokToolUses(value: unknown): ToolUse[] {
  if (!Array.isArray(value)) return [];
  return value.map((tool: any) => {
    const name = stringValue(tool?.name) || stringValue(tool?.tool_name) || stringValue(tool?.function?.name);
    if (!name) return null;
    const raw = tool?.arguments ?? tool?.input ?? tool?.function?.arguments ?? {};
    let input = raw;
    if (typeof raw === 'string') {
      try { input = JSON.parse(raw); } catch { input = raw ? { detail: raw } : {}; }
    }
    return { name, input };
  }).filter((tool): tool is ToolUse => !!tool);
}

function textFromGrokContent(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (!Array.isArray(value)) return '';
  return value.map((block: any) => {
    if (typeof block === 'string') return block;
    if (typeof block?.text === 'string') return block.text;
    if (typeof block?.content === 'string') return block.content;
    return '';
  }).filter(Boolean).join('\n').trim();
}

function grokUsage(value: any): { input: number; output: number; cacheRead: number; cacheWrite5m: number; cacheWrite1h: number } | null {
  if (!value || typeof value !== 'object') return null;
  const input = numberValue(value.input_tokens ?? value.inputTokens);
  const output = numberValue(value.output_tokens ?? value.outputTokens);
  const cacheRead = numberValue(value.cache_read_input_tokens ?? value.cacheReadInputTokens);
  if (input + output + cacheRead === 0) return null;
  return { input, output, cacheRead, cacheWrite5m: 0, cacheWrite1h: 0 };
}

function firstUserTitle(messages: ChatMessage[]): string | null {
  const text = messages.find((message) => message.role === 'user' && message.text.trim())?.text.trim();
  if (!text) return null;
  return replyTitleText(text).replace(/\s+/g, ' ').slice(0, 80);
}

function decodeWorkspaceName(value: string): string | null {
  try { return decodeURIComponent(value); } catch { return null; }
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

function numberValue(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}
