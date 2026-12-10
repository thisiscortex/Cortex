import path from 'node:path';
import type { Conversation, ToolUse } from '@/lib/types';
import type { InstalledAppDetection, InstalledAppOrigin } from '../types';
import { powershellAuthoredTargets } from './powershell-authoring';
import { execCommandLiteral } from './exec-command-literal';

const HTML_FILE = /\.html?$/i;
const PATH_KEYS = /^(?:path|file|file_path|filepath|filename|absolute_path|absolutepath|target_file|targetfile|write_path|output|output_path)$/i;
const DOWNLOAD_COMMAND = /(?:^|[;&|]\s*|\s)(?:curl|wget|aria2c|Invoke-WebRequest|Start-BitsTransfer)\b/i;
const WRITE_TOOL = /(?:^|[_:.\/-])(?:write|edit|apply_patch|multiedit|notebookedit)(?:$|[_:.\/-])/i;
const COMMAND_TOOL = /(?:bash|shell|exec|command|terminal|run)/i;

function cleanPath(value: string): string {
  return value.trim().replace(/^['"`]|['"`,;:)\]}]+$/g, '');
}

function resolvedPath(value: string, cwd: string, anyFile = false): string | null {
  const clean = cleanPath(value);
  if (!clean || (!anyFile && !HTML_FILE.test(clean))) return null;
  if (clean.startsWith('~/') || clean.startsWith('~\\')) return path.join(process.env.HOME || '', clean.slice(2));
  return path.resolve(cwd, clean);
}

function collectPathFields(value: unknown, cwd: string, key = '', depth = 0, anyFile = false): string[] {
  if (depth > 5 || value === null || value === undefined) return [];
  if (typeof value === 'string') {
    if (PATH_KEYS.test(key)) return resolvedPath(value, cwd, anyFile) ? [resolvedPath(value, cwd, anyFile)!] : [];
    return [];
  }
  if (Array.isArray(value)) return value.flatMap((item) => collectPathFields(item, cwd, key, depth + 1, anyFile));
  if (typeof value !== 'object') return [];
  return Object.entries(value as Record<string, unknown>)
    .flatMap(([childKey, item]) => collectPathFields(item, cwd, childKey, depth + 1, anyFile));
}

function commandText(tool: ToolUse): string {
  if (typeof tool.input === 'string') {
    try {
      const parsed = JSON.parse(tool.input);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.workdir === undefined) {
        const command = ['cmd', 'command', 'script', 'detail'].map(key => parsed[key]).find(value => typeof value === 'string');
        if (command !== undefined) return command;
      }
    } catch { /* Code-mode source is not JSON. Keep it opaque until statically decoded. */ }
    return tool.input;
  }
  if (!tool.input || typeof tool.input !== 'object') return '';
  const input = tool.input as Record<string, unknown>;
  return ['cmd', 'command', 'script', 'detail'].map((key) => input[key]).find((value) => typeof value === 'string') as string || '';
}

function patchText(tool: ToolUse): string {
  if (typeof tool.input === 'string') return tool.input;
  if (!tool.input || typeof tool.input !== 'object') return '';
  const input = tool.input as Record<string, unknown>;
  return ['patch', 'input', 'diff'].map((key) => input[key]).find((value) => typeof value === 'string') as string || '';
}

function patchPaths(command: string, cwd: string, anyFile = false): string[] {
  // Current Codex `exec` wraps tools.apply_patch(patch) in JavaScript. The
  // patch variable is a quoted string, so line breaks appear as literal `\n`
  // characters instead of transcript newlines. Accept both representations;
  // this extracts paths only and never evaluates the wrapper source.
  const normalized = command.replace(/\\r\\n|\\n|\\r/g, '\n');
  const header = anyFile ? /^\*\*\* (?:Add|Update) File:\s*(.+?)\s*$/gim : /^\*\*\* (?:Add|Update) File:\s*(.+\.html?)\s*$/gim;
  return [...normalized.matchAll(header)]
    .flatMap((match) => resolvedPath(match[1], cwd, anyFile) ? [resolvedPath(match[1], cwd, anyFile)!] : []);
}

function downloadTargets(command: string, cwd: string): string[] {
  const values = [
    ...[...command.matchAll(/(?:^|\s)(?:-o|--output)\s+(?:['"]([^'"]+)['"]|([^\s;&|]+))/gi)].map((match) => match[1] || match[2]),
    ...[...command.matchAll(/(?:^|\s)-OutFile\s+(?:['"]([^'"]+)['"]|([^\s;&|]+))/gi)].map((match) => match[1] || match[2]),
  ];
  return values.flatMap((value) => resolvedPath(value, cwd) ? [resolvedPath(value, cwd)!] : []);
}

function authoredCommandTargets(command: string, cwd: string): string[] {
  const values = [
    ...patchPaths(command, cwd),
    ...powershellAuthoredTargets(execCommandLiteral(command) ?? command, cwd),
    ...[...command.matchAll(/(?:>|>>|\btee(?:\s+-a)?\s+)(?:\s*)(?:['"]([^'"]+\.html?)['"]|([^\s;&|]+\.html?))/gi)]
      .map((match) => match[1] || match[2]),
  ];
  return values.flatMap((value) => path.isAbsolute(value) && HTML_FILE.test(value)
    ? [path.normalize(value)]
    : resolvedPath(value, cwd) ? [resolvedPath(value, cwd)!] : []);
}

function textPaths(text: string, cwd: string): string[] {
  const values = [
    ...[...text.matchAll(/visualize(?:\uE202)?(\{[^\n]+\})/g)].flatMap((match) => {
      try {
        const parsed = JSON.parse(match[1]);
        return typeof parsed.path === 'string' ? [parsed.path] : [];
      } catch { return []; }
    }),
    ...[...text.matchAll(/(?:file:\/\/)?((?:~[\\/]|\/[\w.@+~ -]|[A-Za-z]:[\\/])[^\s<>()'"`]*?\.html?)(?=$|[\s<>()'"`,.;:])/gi)]
      .map((match) => match[1]),
  ];
  return values.flatMap((value) => resolvedPath(value, cwd) ? [resolvedPath(value, cwd)!] : []);
}

function add(
  detections: Map<string, InstalledAppDetection>,
  rawPath: string,
  origin: InstalledAppOrigin,
  evidence: string,
): void {
  const normalized = path.normalize(rawPath);
  const prior = detections.get(normalized);
  // A download command is stronger evidence than a link to the same file.
  const downloadOverLink = prior?.origin === 'downloaded' && origin === 'downloaded'
    && evidence.endsWith(':download') && prior.evidence.endsWith(':assistant-link');
  if (!prior || (prior.origin === 'downloaded' && origin === 'authored') || downloadOverLink) {
    detections.set(normalized, { path: normalized, origin, evidence });
  }
}

export interface NormalizedDetectorOptions {
  conversation: Conversation;
  cwd: string;
  provider: string;
  writeTool?: RegExp;
  commandTool?: RegExp;
}

/** Provider readers already normalize native transcripts to messages/toolUses. */
export function detectFromNormalizedTranscript(options: NormalizedDetectorOptions): InstalledAppDetection[] {
  const detections = new Map<string, InstalledAppDetection>();
  const writeTool = options.writeTool ?? WRITE_TOOL;
  const commandTool = options.commandTool ?? COMMAND_TOOL;
  for (const message of options.conversation.messages) {
    if (message.role === 'assistant' && message.text) {
      for (const candidate of textPaths(message.text, options.cwd)) {
        add(detections, candidate, 'downloaded', `${options.provider}:assistant-link`);
      }
    }
    for (const tool of message.toolUses ?? []) {
      const name = tool.name || '';
      const inputPaths = collectPathFields(tool.input, options.cwd);
      if (writeTool.test(name)) {
        for (const candidate of inputPaths) add(detections, candidate, 'authored', `${options.provider}:${name}`);
        for (const candidate of patchPaths(patchText(tool), options.cwd)) add(detections, candidate, 'authored', `${options.provider}:${name}`);
      }
      const command = commandTool.test(name) ? commandText(tool) : '';
      if (!command) continue;
      if (DOWNLOAD_COMMAND.test(command)) {
        for (const candidate of downloadTargets(command, options.cwd)) {
          add(detections, candidate, 'downloaded', `${options.provider}:${name}:download`);
        }
      }
      for (const candidate of authoredCommandTargets(command, options.cwd)) {
        add(detections, candidate, 'authored', `${options.provider}:${name}:write`);
      }
    }
  }
  return [...detections.values()];
}

// Idioms by which a shell command or an inline script rewrites a file.
const FILE_WRITE_IDIOM = /\b(?:write_text|write_bytes|writeFile(?:Sync)?|appendFile(?:Sync)?|tee|mv|cp)\b|\bopen\([^)]*['"][wa]\+?b?['"]|\bsed\s+(?:-[A-Za-z]*\s+)*-i|\bperl\s+-[A-Za-z]*i|(?<![\w=<>&-])>{1,2}(?![>&=])/;
const FILE_TOKEN = /[^\s'"`()<>|;&,=\\*{}]+\.[A-Za-z][A-Za-z0-9]{0,7}(?![\w/])/g;

/**
 * Files a command that rewrites files names. A script can name its targets in
 * ways no parser can follow, so this lists every file-looking token of a
 * command that contains a write idiom; the caller keeps only the ones that
 * exist inside the app's project.
 */
function commandWrittenPaths(command: string, cwd: string): string[] {
  if (!FILE_WRITE_IDIOM.test(command)) return [];
  return [...command.matchAll(FILE_TOKEN)]
    .map((match) => match[0])
    .filter((token) => !token.includes('://'))
    .flatMap((token) => resolvedPath(token, cwd, true) ? [resolvedPath(token, cwd, true)!] : []);
}

/**
 * Every file the agent wrote through a write tool or a patch, whatever its
 * extension. The entry HTML of an app is often untouched when a later session
 * edits the rest of the project; these writes show that session did the work.
 */
export function detectFileWrites(options: NormalizedDetectorOptions): string[] {
  const writeTool = options.writeTool ?? WRITE_TOOL;
  const commandTool = options.commandTool ?? COMMAND_TOOL;
  const written = new Set<string>();
  for (const message of options.conversation.messages) {
    for (const tool of message.toolUses ?? []) {
      const name = tool.name || '';
      if (writeTool.test(name)) {
        for (const file of collectPathFields(tool.input, options.cwd, '', 0, true)) written.add(path.normalize(file));
        for (const file of patchPaths(patchText(tool), options.cwd, true)) written.add(path.normalize(file));
      }
      const command = commandTool.test(name) ? commandText(tool) : '';
      if (command) {
        for (const file of patchPaths(command, options.cwd, true)) written.add(path.normalize(file));
        for (const file of commandWrittenPaths(command, options.cwd)) written.add(path.normalize(file));
      }
    }
  }
  return [...written];
}
