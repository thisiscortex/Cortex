import fs from 'fs';
import { projectLabelForCwd, projectSlugForCwd } from '@/lib/project-label';
import path from 'path';
import { attachChatChangeSummaries } from './chat-change-summary';
import { stripBrowserMemory, visibleSessionTitle } from './browser-memory';
import { chatMessageUsage } from './message-usage';
import { GOAL_EVAL_DIR, PROJECTS_DIR, SESSIONS_FILE } from './paths';
import { normalizeTurnModel } from './turn-model';
import type { ChatMessage, Conversation, MessageFile, MessageImage, Project, ToolUse } from './types';
import { uiRefFromToolResult } from './mcp-ui';
import type { UsageTokenBuckets } from './usage/types';
import { cacheClaudeConversation, cachedClaudeConversation, claudeTranscriptRevision, isClaudeInterruptMarker, observeClaudeTurn } from './session-transcripts/claude-observation';

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg', '.heic']);
const DUPLICATE_MESSAGE_WINDOW_MS = 3000;
const PROJECT_LIST_CACHE_MS = 10_000;
const MAX_PROJECT_DIRS = 120;
const MAX_PROJECTS = 80;
const MAX_SESSIONS_PER_PROJECT = 60;
export const DEFAULT_CLAUDE_SESSION_TITLE = 'New Claude chat';

let projectsCache: { at: number; data: Project[] } | null = null;

/**
 * Drop the memoized project list after a mutation. Without this a deleted
 * session or folder reappears in the sidebar on the next poll and only settles
 * once the cache expires on its own.
 */
export function invalidateProjectsCache(): void {
  projectsCache = null;
}

/**
 * The chat UI appends an "Attached files:" block of absolute paths to local CLI
 * prompts (see the session POST route). Pull image attachments out so they can
 * render inline, and return the user-visible text with the block stripped.
 */
export function parseAttachments(text: string): { text: string; images?: MessageImage[]; files?: MessageFile[] } {
  text = stripBrowserMemory(text);
  const m = text.match(/(^|\n)Attached files:\n/);
  if (!m) return { text };

  const markerStart = m.index! + m[1].length;
  const before = text.slice(0, markerStart);
  const block = text.slice(markerStart + 'Attached files:\n'.length);

  const paths = block
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('- '))
    .map((l) => l.slice(2).trim())
    .filter((p) => p && path.isAbsolute(p));
  if (!paths.length) return { text };

  // Uploads are stored as "<uuid>-<original name>"; show the original.
  const displayName = (p: string) => path.basename(p).replace(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-/i,
    '',
  );
  const isImage = (p: string) => IMAGE_EXT.has(path.extname(p).toLowerCase());
  const images = paths
    .filter(isImage)
    .map((p) => ({ name: displayName(p), url: `/api/local-file?path=${encodeURIComponent(p)}` }));
  const files = paths
    .filter((p) => !isImage(p))
    .map((p) => ({ name: displayName(p), path: p }));

  return {
    text: before.trim(),
    images: images.length ? images : undefined,
    files: files.length ? files : undefined,
  };
}

// Pull inline base64 images out of a message's content blocks. Tool results that
// return an image (the screenshot tool) look like a `tool_result` block whose
// nested `content` holds `{ type: 'image', source: { type: 'base64', media_type,
// data } }`; some messages carry a top-level `image` block directly. Each becomes a
// MessageImage backed by a `data:` URL the browser can render with no proxy.
function extractToolResultImages(content: unknown): MessageImage[] {
  if (!Array.isArray(content)) return [];
  const out: MessageImage[] = [];
  const take = (block: any) => {
    if (block?.type !== 'image') return;
    const source = block.source;
    if (source?.type !== 'base64' || !source.data) return;
    const media = source.media_type || 'image/png';
    const ext = media.split('/')[1] || 'png';
    out.push({ name: `screenshot-${out.length + 1}.${ext}`, url: `data:${media};base64,${source.data}` });
  };
  for (const block of content as any[]) {
    if (block?.type === 'tool_result' && Array.isArray(block.content)) block.content.forEach(take);
    else take(block);
  }
  return out;
}

/**
 * Attach any MCP-UI resource a tool returned to the tool call it belongs to,
 * so a reloaded transcript renders the same visualization the live turn did.
 * The HTML is re-cached on read rather than persisted separately — the cache
 * is content-addressed, so this is idempotent however often a session is
 * reopened.
 */
function attachToolResultUi(content: unknown, toolUsesById: Map<string, ToolUse>): void {
  if (!Array.isArray(content)) return;
  for (const block of content as any[]) {
    if (block?.type !== 'tool_result' || typeof block.tool_use_id !== 'string') continue;
    const tool = toolUsesById.get(block.tool_use_id);
    if (!tool || tool.ui) continue;
    const ui = uiRefFromToolResult(block.content);
    if (ui) tool.ui = ui;
  }
}

/**
 * Parse a single local Claude CLI transcript (.jsonl) into a conversation.
 * Mirrors the line-by-line shape the CLI writes: one JSON object per line.
 */
export function readCliSession(filePath: string): Conversation {
  const stat = fs.statSync(filePath);
  const cached = cachedClaudeConversation(filePath, stat);
  if (cached) return cached;
  const lines = fs.readFileSync(filePath, 'utf8').trim().split('\n').filter(Boolean);
  const messages: ChatMessage[] = [];
  const toolUsesById = new Map<string, ToolUse>();
  const foregroundAgentsByToolId = new Map<string, string>();
  let customTitle: string | null = null;
  let aiTitle: string | null = null;
  let inferredTitle: string | null = null;
  let currentModel: string | undefined;
  let activeTurn = false;
  let compactCommandOutputPending = false;

  for (const [recordOrdinal, line] of lines.entries()) {
    let entry: any;
    try {
      entry = JSON.parse(line);
    } catch {
      if (recordOrdinal === lines.length - 1) activeTurn = true;
      continue;
    }
    const itemId = typeof entry.uuid === 'string' && entry.uuid.length <= 256 ? entry.uuid : `record-${recordOrdinal}`;
    activeTurn = observeClaudeTurn(activeTurn, entry);

    // Both title entries are "last wins", and the sidebar reader applies the
    // same precedence — a renamed session must not read one title in the list
    // and a different one in the header it opens into.
    if (entry.type === 'custom-title') customTitle = visibleSessionTitle(entry.customTitle) || null;
    if (entry.type === 'ai-title') aiTitle = visibleSessionTitle(entry.aiTitle) || null;

    if (entry.type === 'user') {
      if (entry.isMeta === true) continue;
      // The summary a compaction hands to the model; the person never wrote it.
      if (entry.isCompactSummary === true) continue;
      if (!inferredTitle && entry.isSidechain !== true) inferredTitle = claudeUserTitle(entry) || null;
      const content = entry.message && entry.message.content;
      const rawText =
        typeof content === 'string'
          ? content
          : Array.isArray(content)
            ? content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('')
            : '';
      if (rawText.includes('<task-notification>')) {
        const agentId = /<task-id>([^<]+)<\/task-id>/.exec(rawText)?.[1] || 'sub-agent';
        const isSubagent = /^[a-zA-Z0-9_-]{1,64}$/.test(agentId) && fs.existsSync(path.join(path.dirname(filePath), path.basename(filePath, '.jsonl'), 'subagents', `agent-${agentId}.jsonl`));
        const failed = /<status>[^<]*(?:fail|error)[^<]*<\/status>/i.test(rawText);
        pushMessage(messages, {
          role: 'assistant', text: '', phase: 'subagent_event', timestamp: entry.timestamp,
          transcriptItemId: `claude-${itemId}-subagent`,
          subagentEvent: { kind: failed ? 'failed' : 'completed', agentId, text: `${isSubagent ? 'Sub-agent' : 'Background task'} ${agentId} ${failed ? 'failed' : 'completed'}` },
        });
        continue;
      }
      if (isClaudeInterruptMarker(rawText)) continue;
      if (isClaudeCompactionCommand(rawText)) {
        compactCommandOutputPending = true;
        continue;
      }
      // Command output is the CLI talking. "Compacted" says nothing the context
      // control does not, but a failed compaction still has to be read.
      if (isLocalCommandOutput(rawText)) {
        const hidden = compactCommandOutputPending && !taggedValue(rawText, 'local-command-stderr');
        compactCommandOutputPending = false;
        const output = hidden ? '' : localCommandOutputText(rawText);
        if (output) pushMessage(messages, { role: 'assistant', text: output, timestamp: entry.timestamp, transcriptItemId: `claude-${itemId}-output` });
        continue;
      }
      compactCommandOutputPending = false;
      const text = displayUserText(rawText);
      if (text) {
        const { text: shown, images, files } = parseAttachments(text);
        pushMessage(messages, { role: 'user', text: shown, images, files, timestamp: entry.timestamp, transcriptItemId: `claude-${itemId}-user` });
      }
      // Images returned by a tool (e.g. the screenshot MCP tool) arrive inline as
      // base64 inside a tool_result block on this user-role entry. Surface them as
      // an assistant image bubble so the screenshot actually renders in the chat
      // instead of being silently dropped — it lands right after the tool call.
      attachToolResultUi(content, toolUsesById);
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block?.type !== 'tool_result' || !foregroundAgentsByToolId.has(block.tool_use_id)) continue;
          const label = foregroundAgentsByToolId.get(block.tool_use_id);
          pushMessage(messages, { role: 'assistant', text: '', phase: 'subagent_event', timestamp: entry.timestamp,
            transcriptItemId: `claude-${itemId}-${block.tool_use_id}-completed`,
            subagentEvent: { kind: block.is_error ? 'failed' : 'completed', agentId: block.tool_use_id,
              text: `${label || 'Sub-agent'} ${block.is_error ? 'failed' : 'completed'}` },
          });
        }
      }
      const toolImages = extractToolResultImages(content);
      if (toolImages.length) {
        pushMessage(messages, {
          role: 'assistant',
          text: '',
          model: currentModel,
          images: toolImages,
          timestamp: entry.timestamp,
          transcriptItemId: `claude-${itemId}-images`,
        });
      }
    }

    if (entry.type === 'system' && entry.subtype === 'local_command') {
      if (isClaudeCompactionCommand(String(entry.content || ''))) continue;
      const text = localCommandOutputText(entry.content);
      if (text) pushMessage(messages, { role: 'assistant', text, timestamp: entry.timestamp, transcriptItemId: `claude-${itemId}-command` });
    }

    if (entry.type === 'assistant') {
      if (
        entry.message?.model === '<synthetic>' ||
        (
          entry.isApiErrorMessage === false &&
          entry.message?.container === null &&
          entry.message?.usage?.input_tokens === 0 &&
          entry.message?.usage?.output_tokens === 0
        )
      ) {
        continue;
      }
      const content = entry.message && entry.message.content;
      if (!Array.isArray(content)) continue;
      const text = content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
      const thinking = content
        .filter((b: any) => b.type === 'thinking')
        .map((b: any) => typeof b.thinking === 'string' ? b.thinking : typeof b.text === 'string' ? b.text : '')
        .filter(Boolean)
        .join('\n\n');
      const toolUses = content
        .filter((b: any) => b.type === 'tool_use')
        .map((b: any) => ({ name: b.name, input: b.input, id: typeof b.id === 'string' ? b.id : undefined }));
      // Indexed so a tool_result later in the file can attach its MCP-UI
      // resource to the call that produced it.
      for (const tool of toolUses) if (tool.id) toolUsesById.set(tool.id, tool);
      for (const block of content) {
        if (block?.type === 'tool_use' && block.name === 'Agent' && block.input?.run_in_background === false && typeof block.id === 'string') {
          foregroundAgentsByToolId.set(block.id, String(block.input?.description || 'Sub-agent'));
        }
      }
      const usage = entry.message?.usage && typeof entry.message.usage === 'object'
        ? entry.message.usage
        : null;
      const model = normalizeTurnModel(entry.message?.model);
      if (model) currentModel = model;
      if (text || thinking || toolUses.length) {
        pushMessage(messages, {
          role: 'assistant',
          text,
          model,
          thinking: thinking || undefined,
          toolUses,
          usage: usage && model ? chatMessageUsage(model, claudeUsageTokens(usage)) : undefined,
          timestamp: entry.timestamp,
          transcriptItemId: `claude-${itemId}-assistant`,
        });
      }
      for (const block of content) {
        if (block?.type !== 'tool_use') continue;
        if (block.name === 'Agent') {
          pushMessage(messages, { role: 'assistant', text: '', phase: 'subagent_event', timestamp: entry.timestamp,
            transcriptItemId: `claude-${itemId}-${block.id || 'agent'}`,
            subagentEvent: { kind: 'spawned', agentId: String(block.id || ''), text: `Starting ${String(block.input?.description || block.input?.subagent_type || 'sub-agent')}` },
          });
        } else if (block.name === 'SendMessage') {
          pushMessage(messages, { role: 'assistant', text: '', phase: 'subagent_event', timestamp: entry.timestamp,
            transcriptItemId: `claude-${itemId}-${block.id || 'send'}`,
            subagentEvent: { kind: 'message_sent', agentId: String(block.input?.to || ''), text: `Message sent to ${String(block.input?.to || 'sub-agent')}` },
          });
        }
      }
    }
  }

  const slug = path.basename(path.dirname(filePath));
  return cacheClaudeConversation(filePath, stat, {
    title: customTitle || aiTitle || inferredTitle,
    messages: attachChatChangeSummaries(messages, { cwd: slugToCwd(slug) }),
    activeTurn,
    revision: claudeTranscriptRevision(stat),
  });
}

function displayUserText(text: string): string {
  const commandName = taggedValue(text, 'command-name');
  if (!commandName) return text;
  const commandArgs = taggedValue(text, 'command-args');
  return [commandName, commandArgs].filter(Boolean).join(' ').trim();
}

function isClaudeCompactionCommand(text: string): boolean {
  const commandName = taggedValue(text, 'command-name').trim().toLowerCase();
  if (commandName === '/compact' || commandName === 'compact') return true;
  return /^\/compact(?:\s|$)/i.test(text.trim());
}

function isLocalCommandOutput(text: string): boolean {
  return /^\s*<local-command-(?:stdout|stderr)>/.test(text);
}

function localCommandOutputText(content: unknown): string {
  if (typeof content !== 'string') return '';
  const stdout = taggedValue(content, 'local-command-stdout');
  const stderr = taggedValue(content, 'local-command-stderr');
  const output = [stdout, stderr].filter(Boolean).join('\n\n').trim() || content.trim();
  // The CLI styles this text for a terminal.
  return output.replace(/\u001b\[[0-9;]*m/g, '').trim();
}

function taggedValue(text: string, tag: string): string {
  const match = text.match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`));
  return match?.[1]?.trim() || '';
}

function claudeUsageTokens(usage: any): UsageTokenBuckets {
  const cacheCreation = safeNumber(usage.cache_creation_input_tokens);
  let cacheWrite5m = safeNumber(usage.cache_creation?.ephemeral_5m_input_tokens);
  let cacheWrite1h = safeNumber(usage.cache_creation?.ephemeral_1h_input_tokens);

  if (cacheCreation > 0 && cacheWrite5m + cacheWrite1h === 0) {
    cacheWrite5m = cacheCreation;
  } else if (cacheCreation > cacheWrite5m + cacheWrite1h) {
    cacheWrite5m += cacheCreation - cacheWrite5m - cacheWrite1h;
  }

  return {
    input: safeNumber(usage.input_tokens),
    output: safeNumber(usage.output_tokens),
    cacheRead: safeNumber(usage.cache_read_input_tokens),
    cacheWrite5m,
    cacheWrite1h,
  };
}

function safeNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function pushMessage(messages: ChatMessage[], message: ChatMessage) {
  const previous = messages[messages.length - 1];
  if (isDuplicateTranscriptMessage(previous, message)) return;
  messages.push(message);
}

function isDuplicateTranscriptMessage(previous: ChatMessage | undefined, next: ChatMessage): boolean {
  if (!previous) return false;
  if (previous.subagentEvent || next.subagentEvent) return false;
  if (previous.role !== next.role || previous.text !== next.text) return false;
  if (previous.images?.length || next.images?.length || previous.toolUses?.length || next.toolUses?.length) return false;

  const previousTime = Date.parse(String(previous.timestamp || ''));
  const nextTime = Date.parse(String(next.timestamp || ''));
  if (!Number.isFinite(previousTime) || !Number.isFinite(nextTime)) return false;

  return Math.abs(nextTime - previousTime) <= DUPLICATE_MESSAGE_WINDOW_MS;
}

/**
 * Build a map of sessionId → contact name from sessions.json.
 * Handles both legacy string entries and new { sessionId, name } objects.
 */
function loadContactNames(): Map<string, string> {
  const map = new Map<string, string>();
  try {
    const raw = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8'));
    for (const entry of Object.values(raw)) {
      if (entry && typeof entry === 'object' && 'sessionId' in (entry as object)) {
        const { sessionId, name } = entry as { sessionId: string; name: string };
        if (sessionId && name) map.set(sessionId, name);
      }
    }
  } catch {
    // sessions.json missing or malformed — no contact names available
  }
  return map;
}

/**
 * Enumerate every CLI project that has at least one session, newest first.
 */
export function listProjects(): Project[] {
  if (projectsCache && Date.now() - projectsCache.at < PROJECT_LIST_CACHE_MS) {
    return projectsCache.data;
  }
  if (!fs.existsSync(PROJECTS_DIR)) return [];

  const contactNames = loadContactNames();

  // Hide internal /goal evaluator projects from both the current state root
  // and older dev/packaged roots. Claude's cwd slug encoding is lossy, but the
  // reserved `/.goal-eval` suffix is stable across those roots.
  const evalSlug = cwdToSlug(GOAL_EVAL_DIR);
  const evalSlugSuffix = cwdToSlug(`${path.sep}${path.basename(GOAL_EVAL_DIR)}`);

  const projectDirs = fs.readdirSync(PROJECTS_DIR)
    .filter((slug) => slug !== evalSlug && !slug.endsWith(evalSlugSuffix))
    .map((slug) => {
      const dir = path.join(PROJECTS_DIR, slug);
      try {
        const stat = fs.statSync(dir);
        return stat.isDirectory() ? { slug, dir, mtime: stat.mtimeMs } : null;
      } catch {
        return null;
      }
    })
    .filter((entry): entry is { slug: string; dir: string; mtime: number } => !!entry)
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, MAX_PROJECT_DIRS);

  const projects = projectDirs.map(({ slug, dir }): Project | null => {
    let entries: string[];
    try {
      entries = fs.readdirSync(dir);
    } catch {
      return null;
    }

    const sessionFiles = entries
      .filter((f) => f.endsWith('.jsonl'))
      .map((f) => {
        const filePath = path.join(dir, f);
        try {
          return { file: f, filePath, stat: fs.statSync(filePath) };
        } catch {
          return null;
        }
      })
      .filter((entry): entry is { file: string; filePath: string; stat: fs.Stats } => !!entry)
      .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)
      .slice(0, MAX_SESSIONS_PER_PROJECT);

    const sessions = sessionFiles
      .map(({ file, filePath, stat }) => {
        const sessionId = file.replace('.jsonl', '');
        const title = readSessionTitle(filePath);
        const contactName = contactNames.get(sessionId);
        return {
          sessionId,
          title: title || DEFAULT_CLAUDE_SESSION_TITLE,
          mtime: stat.mtimeMs,
          ...(contactName ? { contactName } : {}),
        };
      })
      .sort((a, b) => b.mtime - a.mtime);

    const { label } = claudeProjectIdentity(slug, sessionFiles.map((session) => session.filePath));
    return { slug, label, sessions };
  });

  const result = projects
    .filter((p): p is Project => p !== null && p.sessions.length > 0)
    .sort((a, b) => b.sessions[0].mtime - a.sessions[0].mtime)
    .slice(0, MAX_PROJECTS);
  projectsCache = { at: Date.now(), data: result };
  return result;
}

export function readClaudeSessionCwd(filePath: string, slug: string): string | null {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buffer = Buffer.alloc(64 * 1024);
      const read = fs.readSync(fd, buffer, 0, buffer.length, 0);
      for (const line of buffer.toString('utf8', 0, read).split('\n')) {
        if (!line.includes('"cwd"')) continue;
        try {
          const entry = JSON.parse(line);
          if (typeof entry.cwd === 'string' && path.isAbsolute(entry.cwd) && cwdToSlug(entry.cwd) === slug) {
            return path.resolve(entry.cwd);
          }
        } catch {
          // Keep scanning: a partial or malformed line carries no cwd.
        }
      }
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // Fall back to the historical slug-derived label for unreadable sessions.
  }
  return null;
}

// Claude Desktop's "No folder" chats have two private workspace IDs followed
// by a dated scratch folder. This is a display rule only; the original slug
// and recorded cwd still identify the project for reading and resuming.
const CLAUDE_DESKTOP_SCRATCH_SLUG = new RegExp(
  '(?:-Library-Application-Support|-AppData-Roaming)-Claude-scratch-workspaces-'
  + '(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-){2}'
  + 'scratch-\\d{4}-\\d{2}-\\d{2}-[0-9a-f]+$',
  'i',
);

export function claudeProjectIdentity(slug: string, newestSessionFiles: readonly string[]): { label: string; cwd?: string } {
  if (CLAUDE_DESKTOP_SCRATCH_SLUG.test(slug)) return { label: 'Claude / No folder' };
  for (const filePath of newestSessionFiles.slice(0, 3)) {
    const cwd = readClaudeSessionCwd(filePath, slug);
    if (cwd) return { label: projectLabelForCwd(cwd), cwd };
  }
  const resolved = slugToCwd(slug);
  if (resolved) return { label: projectLabelForCwd(resolved), cwd: resolved };
  // The slug's dashes can be separators or part of a name, so it is shown whole
  // rather than split into a folder name that may not exist.
  return { label: slug.replace(/^-/, '') || slug };
}

export function appendClaudeSessionTitle(
  slug: string,
  sessionId: string,
  name: string,
  projectsDir = PROJECTS_DIR,
): void {
  appendClaudeTitleEntry(slug, sessionId, { type: 'custom-title', customTitle: name, sessionId }, projectsDir);
}

/**
 * Record a generated title the way the CLI records its own: an `ai-title`
 * entry, which any `custom-title` (a user rename) still outranks.
 */
export function appendClaudeSessionAiTitle(
  slug: string,
  sessionId: string,
  title: string,
  projectsDir = PROJECTS_DIR,
): void {
  appendClaudeTitleEntry(slug, sessionId, { type: 'ai-title', aiTitle: title, sessionId }, projectsDir);
}

function claudeTranscriptPath(slug: string, sessionId: string, projectsDir: string): string {
  const root = path.resolve(projectsDir);
  // path.join, not path.resolve: root is already absolute, and Next's file
  // tracer turns path.resolve() on a `${…}.jsonl` template into a wildcard over
  // every .jsonl in the build checkout.
  const filePath = path.join(root, slug, `${sessionId}.jsonl`);
  if (!filePath.startsWith(`${root}${path.sep}`) || !fs.existsSync(filePath)) {
    throw Object.assign(new Error('Claude session not found.'), { status: 404 });
  }
  const stat = fs.lstatSync(filePath);
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw Object.assign(new Error('Claude session transcript is not a regular file.'), { status: 400 });
  }
  return filePath;
}

function appendClaudeTitleEntry(slug: string, sessionId: string, entry: Record<string, string>, projectsDir: string): void {
  const filePath = claudeTranscriptPath(slug, sessionId, projectsDir);
  fs.appendFileSync(filePath, `${JSON.stringify(entry)}\n`, { encoding: 'utf8' });
  invalidateProjectsCache();
}

/**
 * The session's explicit title (`custom-title`, else `ai-title`), never the
 * first-message fallback; null when it has none or cannot be read.
 */
export function readClaudeSessionTitleEntry(slug: string, sessionId: string, projectsDir = PROJECTS_DIR): string | null {
  try {
    const filePath = claudeTranscriptPath(slug, sessionId, projectsDir);
    const size = fs.statSync(filePath).size;
    // A first turn is small; a larger transcript keeps its newest title entry near EOF.
    const start = Math.max(0, size - TITLE_FULL_SCAN_MAX_BYTES);
    const fd = fs.openSync(filePath, 'r');
    try {
      const buffer = Buffer.alloc(size - start);
      const read = fs.readSync(fd, buffer, 0, buffer.length, start);
      return titleFromTranscriptSlice(buffer.toString('utf8', 0, read), start > 0);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

/**
 * Scan a transcript slice backwards for the newest title entry.
 *
 * Both title entries are "last wins" in the CLI's own transcript model, and a
 * cleared custom title is re-appended as an empty string rather than removed,
 * so the newest non-empty `custom-title` outranks any `ai-title` and an empty
 * one falls through to the AI title instead of blanking the row. The substring
 * guard runs before JSON.parse because a transcript line is frequently a
 * multi-kilobyte attachment that can never be a title.
 */
function titleFromTranscriptSlice(slice: string, partialFirstLine: boolean): string | null {
  const lines = slice.split('\n');
  if (partialFirstLine) lines.shift();

  let aiTitle: string | null = null;
  let customSettled = false;
  let aiSettled = false;
  for (let i = lines.length - 1; i >= 0 && !(customSettled && aiSettled); i--) {
    const line = lines[i];
    if (!/"type"\s*:\s*"(?:custom-title|ai-title)"/.test(line)) continue;
    let entry: any;
    try {
      entry = JSON.parse(line);
    } catch {
      continue; // a truncated or malformed line carries no decision
    }
    // The newest entry of each kind decides, so a later one that cleared the
    // title settles it as absent rather than letting an older value resurface.
    if (entry.type === 'custom-title' && !customSettled) {
      customSettled = true;
      const title = visibleSessionTitle(entry.customTitle);
      if (title) return title;
    } else if (entry.type === 'ai-title' && !aiSettled) {
      aiSettled = true;
      aiTitle = visibleSessionTitle(entry.aiTitle) || null;
    }
  }
  return aiTitle;
}

/**
 * The CLI re-appends its session metadata block on every transcript write, so
 * for an active session the newest title lands within a few tens of kilobytes
 * of EOF however large the file has grown — one small read covers nearly every
 * session. A session renamed once and never written to again keeps its only
 * title entry wherever it was written, which on this machine is as deep as
 * 177KB, so a miss falls back to a full scan. That fallback is bounded and
 * rare: it is the untitled transcripts that pay it on every listing.
 */
const TITLE_TAIL_BYTES = 64 * 1024;
const TITLE_FULL_SCAN_MAX_BYTES = 4 * 1024 * 1024;

function inferredClaudeTitle(text: unknown): string {
  if (typeof text !== 'string' || isClaudeCompactionCommand(text) || text.includes('<task-notification>')) return '';
  const withoutAttachments = displayUserText(text).split(/(?:^|\n)Attached files:\n/)[0];
  const visible = visibleSessionTitle(parseAttachments(withoutAttachments).text);
  return Array.from(visible).slice(0, 80).join('');
}

function claudeUserTitle(entry: any): string {
  const content = entry.message?.content;
  const text = typeof content === 'string' ? content : Array.isArray(content)
    ? content.filter((block) => block?.type === 'text' && typeof block.text === 'string').map((block) => block.text).join('\n') : '';
  return inferredClaudeTitle(text);
}

function firstClaudeUserTitle(slice: string): string | null {
  for (const line of slice.split('\n')) {
    if (!/"type"\s*:\s*"user"/.test(line)) continue;
    try {
      const entry = JSON.parse(line);
      if (entry.type !== 'user' || entry.isMeta === true || entry.isSidechain === true) continue;
      const title = claudeUserTitle(entry);
      if (title) return title;
    } catch { /* A partial final write is retried after its file revision changes. */ }
  }
  return null;
}

/** Like readSessionTitle, but an unreadable file throws so a caller can tell it from an untitled one. */
export function readSessionTitleOrThrow(filePath: string): string | null {
  const fd = fs.openSync(filePath, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    if (!size) return null;

    const tailBytes = Math.min(size, TITLE_TAIL_BYTES);
    const tailStart = size - tailBytes;
    const prefix = tailStart > 0 ? 1 : 0;
    const tail = Buffer.alloc(tailBytes + prefix);
    const tailRead = fs.readSync(fd, tail, 0, tail.length, tailStart - prefix);
    const tailText = tail.toString('utf8', prefix, tailRead);
    const tailTitle = titleFromTranscriptSlice(tailText, prefix > 0 && tail[0] !== 10);
    if (tailTitle) return tailTitle;
    if (tailStart === 0) return firstClaudeUserTitle(tailText);
    if (size > TITLE_FULL_SCAN_MAX_BYTES) {
      const head = Buffer.alloc(TITLE_TAIL_BYTES);
      const headRead = fs.readSync(fd, head, 0, head.length, 0);
      return firstClaudeUserTitle(head.toString('utf8', 0, headRead));
    }

    const whole = Buffer.alloc(size);
    const wholeRead = fs.readSync(fd, whole, 0, size, 0);
    const text = whole.toString('utf8', 0, wholeRead);
    return titleFromTranscriptSlice(text, false) || firstClaudeUserTitle(text);
  } finally {
    fs.closeSync(fd);
  }
}

export function readSessionTitle(filePath: string): string | null {
  try {
    return readSessionTitleOrThrow(filePath);
  } catch {
    /* ignore unreadable file */
  }
  return null;
}

/**
 * Encode an absolute working directory into a Claude CLI project slug. The CLI
 * names each project dir after its cwd with every non-alphanumeric character
 * replaced by '-' (e.g. /Users/a.b/My-App → -Users-a-b-My-App). This is the
 * forward direction of slugToCwd; the latter's DFS exists only because the
 * encoding is lossy on decode.
 */
export function cwdToSlug(cwd: string): string {
  return projectSlugForCwd(cwd);
}

/**
 * Find the project slug whose directory holds a given session transcript.
 * Used after creating a session to locate it without trusting the (lossy) slug
 * encoding; falls back to null if the CLI hasn't written the file yet.
 */
export function findSlugForSession(sessionId: string): string | null {
  if (!fs.existsSync(PROJECTS_DIR)) return null;
  const file = sessionId + '.jsonl';
  for (const slug of fs.readdirSync(PROJECTS_DIR)) {
    try {
      if (fs.existsSync(path.join(PROJECTS_DIR, slug, file))) return slug;
    } catch {
      /* ignore unreadable dir */
    }
  }
  return null;
}

/** Resolve a session transcript path, guarding against path traversal. */
export function resolveSessionPath(slug: string, sessionId: string): string | null {
  const filePath = path.join(PROJECTS_DIR, slug, sessionId + '.jsonl');
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(path.resolve(PROJECTS_DIR) + path.sep)) return null;
  return resolved;
}

/** Resolve a Claude project to one unambiguous cwd recorded by its transcripts. */
export function cwdForClaudeProject(slug: string): string | null {
  const projectDir = path.resolve(PROJECTS_DIR, slug);
  if (!projectDir.startsWith(path.resolve(PROJECTS_DIR) + path.sep)) return null;

  let files: string[];
  try {
    files = fs.readdirSync(projectDir).filter((file) => file.endsWith('.jsonl'));
  } catch {
    return null;
  }

  const candidates = new Set<string>();
  for (const file of files) {
    try {
      const fd = fs.openSync(path.join(projectDir, file), 'r');
      try {
        const buf = Buffer.alloc(64 * 1024);
        const read = fs.readSync(fd, buf, 0, buf.length, 0);
        for (const line of buf.toString('utf8', 0, read).split('\n')) {
          try {
            const entry = JSON.parse(line);
            if (typeof entry.cwd === 'string' && path.isAbsolute(entry.cwd) && cwdToSlug(entry.cwd) === slug) {
              candidates.add(path.resolve(entry.cwd));
            }
          } catch {
            // Ignore incomplete or malformed transcript lines.
          }
        }
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      // Try another transcript in the same project group.
    }
  }

  if (candidates.size === 1) return [...candidates][0];
  return null;
}

/**
 * Reconstruct the original working directory from a Claude project slug.
 * The encoding (cwdToSlug) is lossy: every non-alphanumeric source character —
 * '/', '.', '_', spaces, literal '-' — collapses to '-', so a slug cannot be
 * decoded by guessing characters. Instead we walk the real filesystem and match
 * each directory entry against the slug by its own encoded form. Returns the
 * first existing directory that round-trips to the slug, or null.
 */
export function slugToCwd(slug: string): string | null {
  // Windows: Claude CLI encodes C:\foo\bar as C--foo-bar (drive letter + '--' + rest)
  const winMatch = slug.match(/^([A-Za-z])--(.*)$/);
  if (winMatch) {
    const root = winMatch[1].toUpperCase() + ':\\';
    return resolveEncodedPath(root, winMatch[2]);
  }
  if (!slug.startsWith('-')) return null;
  return resolveEncodedPath('/', slug.slice(1));
}

// `rest` is the remaining slug after the current directory, with the leading
// separator already consumed. Each child whose encoded name matches the next
// slug segment is explored until one yields an existing full path.
function resolveEncodedPath(current: string, rest: string): string | null {
  if (rest === '') return fs.existsSync(current) ? current : null;

  let entries: string[];
  try {
    entries = fs.readdirSync(current);
  } catch {
    return null; // unreadable/non-existent prefix → dead end
  }

  for (const name of entries) {
    const enc = cwdToSlug(name);
    if (rest === enc) {
      const full = path.join(current, name);
      if (fs.existsSync(full)) return full;
    } else if (rest.startsWith(enc + '-')) {
      // '-' here is an encoded path separator; descend into this child.
      const r = resolveEncodedPath(path.join(current, name), rest.slice(enc.length + 1));
      if (r) return r;
    }
  }
  return null;
}
