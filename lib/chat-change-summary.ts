import path from 'path';
import type { ChatMessage, MessageChangeFile, MessageChangeSummary, ToolUse } from './types';

interface AttachOptions {
  cwd?: string | null;
}

interface MutableChange extends MessageChangeFile {
  diff?: string;
}

export function attachChatChangeSummaries(messages: ChatMessage[], options: AttachOptions = {}): ChatMessage[] {
  if (!messages.length) return messages;
  const next = messages.map((message) => (
    message.changeSummary?.scope === 'chat'
      ? { ...message, changeSummary: undefined }
      : message
  ));

  let turnStart = -1;
  for (let i = 0; i <= next.length; i++) {
    if (i < next.length && next[i].role !== 'user') continue;
    if (turnStart >= 0) attachTurnSummary(next, turnStart, i, options);
    turnStart = i;
  }

  return next;
}

function attachTurnSummary(messages: ChatMessage[], turnStart: number, turnEnd: number, options: AttachOptions) {
  const turn = messages.slice(turnStart + 1, turnEnd);
  if (!turn.length) return;
  if (turn.some((message) => message.changeSummary && message.changeSummary.scope !== 'chat')) return;

  const files = boundTurnDiffs(mergeChanges(turn.flatMap((message) => (
    message.toolUses?.flatMap((tool) => changesFromTool(tool, options.cwd)) || []
  ))));
  if (!files.length) return;

  let target = -1;
  for (let i = turnEnd - 1; i > turnStart; i--) {
    if (messages[i].role === 'assistant' && !messages[i].toolUses?.length) {
      target = i;
      break;
    }
  }
  if (target < 0) {
    for (let i = turnEnd - 1; i > turnStart; i--) {
      if (messages[i].role === 'assistant') {
        target = i;
        break;
      }
    }
  }
  if (target < 0) return;

  const signature = files.map((file) => `${file.status}:${file.path}:${file.additions}:${file.deletions}`).join('|');
  messages[target] = {
    ...messages[target],
    changeSummary: {
      baselineId: `chat:${turnStart}:${hashString(signature)}`,
      scope: 'chat',
      createdAt: String(messages[target].timestamp || new Date().toISOString()),
      repoRoot: options.cwd || '',
      branch: 'chat',
      head: null,
      summary: {
        files: files.length,
        additions: files.reduce((sum, file) => sum + file.additions, 0),
        deletions: files.reduce((sum, file) => sum + file.deletions, 0),
      },
      files,
    },
  };
}

function changesFromTool(tool: ToolUse, cwd?: string | null): MutableChange[] {
  const name = tool.name.toLowerCase();
  if (name === 'apply_patch') {
    return parseApplyPatch(toolInputText(tool.input), cwd);
  }
  if (name === 'edit') {
    return changeFromEditInput(tool.input, cwd);
  }
  if (name === 'notebookedit') {
    return changeFromNotebookEditInput(tool.input, cwd);
  }
  if (name === 'multiedit') {
    return changeFromMultiEditInput(tool.input, cwd);
  }
  if (name === 'write') {
    return changeFromWriteInput(tool.input, cwd);
  }
  if (name.includes('str_replace')) {
    return changeFromStrReplaceInput(tool.input, cwd);
  }
  return [];
}

function parseApplyPatch(patch: string, cwd?: string | null): MutableChange[] {
  if (!patch.trim()) return [];
  const changes: MutableChange[] = [];
  let current: MutableChange | null = null;
  let currentDiff: string[] = [];

  const finish = () => {
    if (!current) return;
    changes.push({
      ...current,
      diff: currentDiff.join('\n'),
    });
    current = null;
    currentDiff = [];
  };

  for (const line of patch.split(/\r?\n/)) {
    const addMatch = line.match(/^\*\*\* Add File: (.+)$/);
    const updateMatch = line.match(/^\*\*\* Update File: (.+)$/);
    const deleteMatch = line.match(/^\*\*\* Delete File: (.+)$/);
    const moveMatch = line.match(/^\*\*\* Move to: (.+)$/);

    if (addMatch || updateMatch || deleteMatch) {
      finish();
      const filePath = normalizeToolPath((addMatch || updateMatch || deleteMatch)![1], cwd);
      current = {
        path: filePath,
        status: addMatch ? 'A' : deleteMatch ? 'D' : 'M',
        additions: 0,
        deletions: 0,
      };
      currentDiff = [line];
      continue;
    }

    // Envelope marker, not file content; it would otherwise trail the last file's diff.
    if (line.trim() === '*** End Patch') {
      finish();
      continue;
    }

    if (moveMatch && current) {
      current.oldPath = current.path;
      current.path = normalizeToolPath(moveMatch[1], cwd);
      current.status = 'R';
    }

    if (!current) continue;
    currentDiff.push(line);
    if (line.startsWith('+') && !line.startsWith('+++')) current.additions += 1;
    else if (line.startsWith('-') && !line.startsWith('---')) current.deletions += 1;
  }
  finish();
  return changes.filter((file) => file.additions > 0 || file.deletions > 0 || file.status === 'D');
}

function changeFromEditInput(input: unknown, cwd?: string | null): MutableChange[] {
  const value = objectInput(input);
  const filePath = stringValue(value.file_path) || stringValue(value.path);
  if (!filePath) return [];
  const path = normalizeToolPath(filePath, cwd);
  const oldText = stringValue(value.old_string) || stringValue(value.oldText);
  const newText = stringValue(value.new_string) || stringValue(value.newText);
  return [{
    path,
    status: 'M',
    additions: countLines(newText),
    deletions: countLines(oldText),
    diff: replacementDiff('Update', path, [{ oldText, newText }]),
  }];
}

// NotebookEdit carries only the new cell source, so the old side of a replace is
// unknown: count and show the inserted source only when it is an insert.
function changeFromNotebookEditInput(input: unknown, cwd?: string | null): MutableChange[] {
  const value = objectInput(input);
  const filePath = stringValue(value.notebook_path) || stringValue(value.file_path) || stringValue(value.path);
  if (!filePath) return [];
  const path = normalizeToolPath(filePath, cwd);
  const mode = stringValue(value.edit_mode).toLowerCase() || 'replace';
  const source = stringValue(value.new_source) || stringValue(value.new_string);
  return [{
    path,
    status: 'M',
    additions: mode === 'delete' ? 0 : countLines(source),
    deletions: 0,
    diff: mode === 'insert' ? replacementDiff('Update', path, [{ oldText: '', newText: source }]) : undefined,
  }];
}

function changeFromMultiEditInput(input: unknown, cwd?: string | null): MutableChange[] {
  const value = objectInput(input);
  const filePath = stringValue(value.file_path) || stringValue(value.path);
  if (!filePath || !Array.isArray(value.edits)) return [];
  const path = normalizeToolPath(filePath, cwd);
  const edits = value.edits.map((edit: unknown) => {
    const item = objectInput(edit);
    return { oldText: stringValue(item.old_string), newText: stringValue(item.new_string) };
  });
  return [{
    path,
    status: 'M',
    additions: edits.reduce((sum: number, edit: TextReplacement) => sum + countLines(edit.newText), 0),
    deletions: edits.reduce((sum: number, edit: TextReplacement) => sum + countLines(edit.oldText), 0),
    diff: replacementDiff('Update', path, edits),
  }];
}

function changeFromWriteInput(input: unknown, cwd?: string | null): MutableChange[] {
  const value = objectInput(input);
  const filePath = stringValue(value.file_path) || stringValue(value.path);
  if (!filePath) return [];
  const path = normalizeToolPath(filePath, cwd);
  const content = stringValue(value.content) || stringValue(value.text);
  return [{
    path,
    status: 'A',
    additions: countLines(content),
    deletions: 0,
    diff: replacementDiff('Add', path, [{ oldText: '', newText: content }]),
  }];
}

function changeFromStrReplaceInput(input: unknown, cwd?: string | null): MutableChange[] {
  const value = objectInput(input);
  const filePath = stringValue(value.file_path) || stringValue(value.path);
  if (!filePath) return [];
  const path = normalizeToolPath(filePath, cwd);
  const command = stringValue(value.command).toLowerCase();
  if (command === 'create' || command === 'write') {
    const content = stringValue(value.file_text) || stringValue(value.content);
    return [{
      path,
      status: 'A',
      additions: countLines(content),
      deletions: 0,
      diff: replacementDiff('Add', path, [{ oldText: '', newText: content }]),
    }];
  }
  const oldText = stringValue(value.old_str) || stringValue(value.old_string);
  const newText = stringValue(value.new_str) || stringValue(value.new_string);
  return [{
    path,
    status: 'M',
    additions: countLines(newText),
    deletions: countLines(oldText),
    diff: replacementDiff('Update', path, [{ oldText, newText }]),
  }];
}

interface TextReplacement {
  oldText: string;
  newText: string;
}

// Tool inputs are the only record of a non-git chat edit, so they are rendered
// as a transcript patch (parseTranscriptPatch). Bounded: transcripts ship whole
// summaries to the renderer, and an oversized diff falls back to the panel's
// "no patch text" placeholder instead of bloating the payload.
const CHAT_DIFF_LIMIT = 64 * 1024;
// Every turn's summary rides along on each transcript load, so the whole turn
// is bounded too; files past the budget keep their counts but lose the diff.
const CHAT_TURN_DIFF_LIMIT = 256 * 1024;

function boundTurnDiffs(files: MutableChange[]): MutableChange[] {
  let used = 0;
  return files.map((file) => {
    if (!file.diff) return file;
    if (used + file.diff.length > CHAT_TURN_DIFF_LIMIT) return { ...file, diff: undefined };
    used += file.diff.length;
    return file;
  });
}

function replacementDiff(kind: 'Add' | 'Update', filePath: string, edits: TextReplacement[]): string | undefined {
  const lines = [`*** ${kind} File: ${filePath}`];
  for (const edit of edits) {
    if (!edit.oldText && !edit.newText) continue;
    if (kind === 'Update') lines.push('@@');
    for (const line of splitLines(edit.oldText)) lines.push(`-${line}`);
    for (const line of splitLines(edit.newText)) lines.push(`+${line}`);
  }
  if (lines.length === 1) return undefined;
  return boundedDiff(lines.join('\n'));
}

function boundedDiff(diff: string | undefined): string | undefined {
  return diff && diff.length <= CHAT_DIFF_LIMIT ? diff : undefined;
}

function splitLines(value: string): string[] {
  if (!value) return [];
  return value.replace(/\r?\n$/, '').split(/\r?\n/);
}

function mergeChanges(changes: MutableChange[]): MutableChange[] {
  const byPath = new Map<string, MutableChange>();
  for (const change of changes) {
    const existing = byPath.get(change.path);
    if (!existing) {
      byPath.set(change.path, { ...change });
      continue;
    }
    // A no-op edit (nothing added or removed) neither adds to nor breaks the
    // diff. Otherwise a file with any piece lacking a recordable diff cannot be
    // shown as a partial patch, so a missing piece keeps the merged diff missing.
    const existingHasContent = hasContent(existing);
    if (hasContent(change)) {
      existing.diff = !existingHasContent
        ? change.diff
        : existing.diff && change.diff ? boundedDiff(`${existing.diff}\n${change.diff}`) : undefined;
    }
    existing.additions += change.additions;
    existing.deletions += change.deletions;
    existing.status = mergeStatus(existing.status, change.status);
    existing.oldPath = existing.oldPath || change.oldPath;
  }
  return Array.from(byPath.values()).sort((a, b) => a.path.localeCompare(b.path));
}

function hasContent(change: MutableChange): boolean {
  return change.additions > 0 || change.deletions > 0 || change.status === 'D';
}

function mergeStatus(a: string, b: string): string {
  if (a === b) return a;
  // A later delete wins: the file is gone at the end of the turn.
  if (b === 'D') return 'D';
  if (a === 'A' && b !== 'D') return 'A';
  if (a === 'D' && b === 'A') return 'M';
  if (a === 'R' || b === 'R') return 'R';
  return 'M';
}

function toolInputText(input: unknown): string {
  if (typeof input === 'string') return input;
  const value = objectInput(input);
  return stringValue(value.changes) || stringValue(value.patch) || stringValue(value.input);
}

function objectInput(input: unknown): Record<string, any> {
  if (!input) return {};
  if (typeof input === 'string') {
    try {
      const parsed = JSON.parse(input);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof input === 'object' && !Array.isArray(input) ? input as Record<string, any> : {};
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function countLines(value: string): number {
  if (!value) return 0;
  return value.endsWith('\n') ? value.slice(0, -1).split(/\r?\n/).length : value.split(/\r?\n/).length;
}

function normalizeToolPath(filePath: string, cwd?: string | null): string {
  const clean = filePath.trim().replace(/^["']|["']$/g, '');
  if (cwd && path.isAbsolute(clean)) {
    const relative = path.relative(cwd, clean);
    if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) return relative;
  }
  return clean.replaceAll(path.sep, '/');
}

function hashString(value: string): string {
  let hash = 5381;
  for (let i = 0; i < value.length; i++) {
    hash = ((hash << 5) + hash) ^ value.charCodeAt(i);
  }
  return (hash >>> 0).toString(36);
}
