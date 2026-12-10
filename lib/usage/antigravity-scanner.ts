import fs from 'fs';
import { readUsageLines } from './read-lines';
import os from 'os';
import path from 'path';
import {
  ANTIGRAVITY_BRAIN_DIR,
  ANTIGRAVITY_CLI_BRAIN_DIR,
  ANTIGRAVITY_CLI_CACHE_FILE,
  ANTIGRAVITY_IDE_BRAIN_DIR,
} from '@/lib/paths';
import type { UsageEvent, UsageFileSummary, UsageSessionTitle, UsageTokenBuckets } from './types';
import { firstLine, isUnderDir, stringValue } from './util';

type AntigravitySource = 'cli' | 'agent' | 'ide';

interface AntigravityUsageFile {
  filePath: string;
  sessionId: string;
  source: AntigravitySource;
  cwd?: string | null;
}

interface AntigravityParseResult {
  events: UsageEvent[];
  sessionTitles?: UsageSessionTitle[];
  warnings?: string[];
}

const ANTIGRAVITY_MODEL_FALLBACK = 'unknown-antigravity-model';

export function listAntigravityUsageFiles(): string[] {
  return antigravityUsageFiles().map((entry) => entry.filePath);
}

export async function parseAntigravityUsageFile(filePath: string, stat: fs.Stats): Promise<UsageFileSummary> {
  const result = await parseAntigravityFile(filePath, antigravityUsageFileForPath(filePath));
  return {
    provider: 'antigravity',
    filePath,
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    events: result.events,
    sessionTitles: result.sessionTitles,
    warnings: result.warnings,
  };
}

function antigravityUsageFiles(): AntigravityUsageFile[] {
  const cwdByConversation = reverseCwdCache();
  return [
    ...transcriptFilesForBrainRoot(ANTIGRAVITY_CLI_BRAIN_DIR, 'cli', cwdByConversation),
    ...transcriptFilesForBrainRoot(ANTIGRAVITY_BRAIN_DIR, 'agent'),
    ...transcriptFilesForBrainRoot(ANTIGRAVITY_IDE_BRAIN_DIR, 'ide'),
  ];
}

function transcriptFilesForBrainRoot(
  root: string,
  source: AntigravitySource,
  cwdByConversation = new Map<string, string>(),
): AntigravityUsageFile[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }

  const out: AntigravityUsageFile[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const sessionId = entry.name;
    const logDir = path.join(root, sessionId, '.system_generated', 'logs');
    const fullTranscript = path.join(logDir, 'transcript_full.jsonl');
    const transcript = path.join(logDir, 'transcript.jsonl');
    const filePath = fs.existsSync(fullTranscript) ? fullTranscript : fs.existsSync(transcript) ? transcript : null;
    if (!filePath) continue;
    out.push({
      filePath,
      sessionId,
      source,
      cwd: source === 'cli' ? cwdByConversation.get(sessionId) || null : null,
    });
  }
  return out;
}

function antigravityUsageFileForPath(filePath: string): AntigravityUsageFile {
  const roots: Array<[string, AntigravitySource]> = [
    [ANTIGRAVITY_CLI_BRAIN_DIR, 'cli'],
    [ANTIGRAVITY_BRAIN_DIR, 'agent'],
    [ANTIGRAVITY_IDE_BRAIN_DIR, 'ide'],
  ];
  const cwdByConversation = reverseCwdCache();
  for (const [root, source] of roots) {
    if (!isUnderDir(filePath, root)) continue;
    const relative = path.relative(root, filePath);
    const sessionId = relative.split(path.sep)[0] || path.basename(path.dirname(path.dirname(path.dirname(filePath))));
    return {
      filePath,
      sessionId,
      source,
      cwd: source === 'cli' ? cwdByConversation.get(sessionId) || null : null,
    };
  }
  return {
    filePath,
    sessionId: path.basename(path.dirname(path.dirname(path.dirname(filePath)))) || path.basename(filePath),
    source: 'cli',
    cwd: null,
  };
}

async function parseAntigravityFile(filePath: string, meta: AntigravityUsageFile): Promise<AntigravityParseResult> {
  const events: UsageEvent[] = [];
  const warnings: string[] = [];
  let cwd = meta.cwd || null;
  let model = ANTIGRAVITY_MODEL_FALLBACK;
  let title: string | null = null;
  let unparsable = 0;
  let lineNo = 0;

  for await (const line of readUsageLines(filePath)) {
    lineNo++;
    if (!line.trim()) continue;

    let step: any;
    try {
      step = JSON.parse(line);
    } catch {
      unparsable++;
      continue;
    }

    const content = stepContent(step);
    const stepModel = modelFromStep(step, content);
    if (stepModel) model = stepModel;
    cwd ||= cwdFromStep(step, content);

    if (!title && String(step.type || '') === 'USER_INPUT') {
      const userText = visibleUserText(content);
      if (isLocalUsageSlashCommand(userText)) return { events: [] };
      if (userText) title = firstLine(userText, 80);
    }

    const timestamp = stringValue(step.created_at) || stringValue(step.timestamp) || new Date(0).toISOString();
    const tokens = tokensForStep(step, content);
    if (!tokenCount(tokens)) continue;

    events.push({
      provider: 'antigravity',
      model,
      timestamp,
      cwd: cwd || os.homedir(),
      sessionId: meta.sessionId,
      tokens,
      dedupKey: `antigravity:${meta.source}:${meta.sessionId}:${step.step_index ?? lineNo}`,
    });
  }

  if (unparsable) warnings.push(`${unparsable} Antigravity transcript lines were not valid JSON.`);
  return {
    events,
    sessionTitles: title ? [{ sessionId: meta.sessionId, title }] : undefined,
    warnings: warnings.length ? warnings : undefined,
  };
}

function stepContent(step: any): string {
  const parts: string[] = [];
  if (typeof step.content === 'string' && step.content.trim()) parts.push(step.content);
  if (Array.isArray(step.tool_calls) && step.tool_calls.length) {
    try {
      parts.push(JSON.stringify(step.tool_calls));
    } catch {
      parts.push(String(step.tool_calls));
    }
  }
  return parts.join('\n');
}

function tokensForStep(step: any, content: string): UsageTokenBuckets {
  const count = estimateTokens(content);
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

function estimateTokens(content: string): number {
  const text = content.trim();
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

function tokenCount(tokens: UsageTokenBuckets): number {
  return tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite5m + tokens.cacheWrite1h;
}

function modelFromStep(step: any, content: string): string | null {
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

function cwdFromStep(step: any, content: string): string | null {
  const direct = stringValue(step.cwd) || stringValue(step.workspace) || stringValue(step.workspace_uri);
  if (direct) return normalizeFilePath(direct);

  const workspace = content.match(/workspace [`"]((?:file:\/\/)?\/[^`"\n]+)[`"]/i);
  if (workspace?.[1]) return normalizeFilePath(workspace[1]);

  const projectDirectory = content.match(/Project Directory:\s*((?:file:\/\/)?\/[^\n]+)/i);
  if (projectDirectory?.[1]) return normalizeFilePath(projectDirectory[1]);

  const appData = content.match(/App Data Directory:\s*((?:file:\/\/)?\/[^\n]+)/i);
  if (appData?.[1]) return normalizeFilePath(appData[1]);
  return null;
}

function normalizeFilePath(value: string): string {
  return value.replace(/^file:\/\//i, '').trim();
}

function visibleUserText(content: string): string {
  const request = extractUserRequest(content)
    .replace(/--- CORTEX_BROWSER_MEMORY_START ---[\s\S]*?--- CORTEX_BROWSER_MEMORY_END ---/g, '')
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, '')
    .trim();
  return request || content.trim();
}

function isLocalUsageSlashCommand(value: string): boolean {
  return /^\/(?:quota|usage)\b/i.test(value.trim());
}

function extractUserRequest(content: string): string {
  const match = content.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
  return (match ? match[1] : content).trim();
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
