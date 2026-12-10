import fs from 'node:fs';
import path from 'node:path';
import { STATE_DIR } from '@/lib/paths';
import type { InboundCallResult } from '@/lib/voice/inbound-call-result';

const HISTORY_LIMIT = 100;
const NOTE_READ_BYTES_LIMIT = 256 * 1024;
const NOTE_FILENAME = /^\d{12}-[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.md$/;

export interface WindowsInboundCallNoteSummary {
  fileName: string;
  path: string;
  updatedAt: string;
}

export interface WindowsInboundCallNoteDetail {
  fileName: string;
  updatedAt: string;
  content: string;
}

function notesDirectory(override?: string): string {
  return path.resolve(override || path.join(STATE_DIR, 'inbound-calls', 'windows'));
}

function noteError(message: string): never {
  throw Object.assign(new Error(message), { code: 'windows_inbound_note_invalid' });
}

function yaml(value: string): string {
  return JSON.stringify(value.replace(/[\r\n]+/g, ' '));
}

function markdown(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replace(/^\s*(?:#|---)/, '\\$&').replace(/<\/?(?:script|iframe|object)\b/gi, '');
}

export function writeWindowsInboundNote(result: InboundCallResult, receivedAt: number, durationSeconds: number): string {
  const directory = notesDirectory();
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const received = new Date(receivedAt);
  const stamp = received.toISOString().slice(0, 16).replace(/[-:T]/g, '');
  const noteId = `${stamp}-${result.sessionId}.md`;
  const destination = path.join(directory, noteId);
  const temporary = `${destination}.${process.pid}.tmp`;
  const frontmatter = [
    '---',
    'platform: windows',
    `session: ${yaml(result.sessionId)}`,
    `received: ${received.toISOString()}`,
    `duration_seconds: ${Math.max(0, Math.min(3600, Math.floor(durationSeconds)))}`,
    `outcome: ${result.outcome}`,
    `urgency: ${result.urgency}`,
    ...(result.callerName ? [`caller_name: ${yaml(result.callerName)}`] : []),
    ...(result.callbackNumber ? [`callback_number: ${yaml(result.callbackNumber)}`] : []),
    ...(result.organization ? [`organization: ${yaml(result.organization)}`] : []),
    'transcript_stored: false',
    '---',
  ];
  const body = [
    ...frontmatter,
    '',
    '# Incoming call message',
    '',
    '## Purpose',
    markdown(result.purpose),
    '',
    '## Details',
    ...(result.details.length ? result.details.map((item) => `- ${markdown(item)}`) : ['- No additional details.']),
    '',
    '## Follow-ups',
    ...(result.followUps.length ? result.followUps.map((item) => `- [ ] ${markdown(item)}`) : ['- [ ] No follow-up requested.']),
    '',
    '## Summary',
    markdown(result.summary),
    '',
  ].join('\n');
  let descriptor: number | null = null;
  try {
    descriptor = fs.openSync(temporary, 'wx', 0o600);
    fs.writeFileSync(descriptor, body, { encoding: 'utf8' });
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = null;
    fs.renameSync(temporary, destination);
  } finally {
    try { if (descriptor !== null) fs.closeSync(descriptor); } catch { }
    try { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); } catch { }
  }
  return noteId;
}

/** List only regular Windows Call Assistant reports from its fixed state root. */
export function listWindowsInboundCallNotes(
  input: { notesDir?: string; limit?: number } = {},
): readonly WindowsInboundCallNoteSummary[] {
  const root = notesDirectory(input.notesDir);
  const limit = Math.min(HISTORY_LIMIT, Math.max(1, Math.floor(input.limit || HISTORY_LIMIT)));
  let directory: fs.Stats;
  try {
    directory = fs.lstatSync(root);
  } catch {
    return Object.freeze([]);
  }
  if (!directory.isDirectory() || directory.isSymbolicLink()) return Object.freeze([]);

  const notes: WindowsInboundCallNoteSummary[] = [];
  try {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isFile() || !NOTE_FILENAME.test(entry.name)) continue;
      const notePath = path.resolve(root, entry.name);
      if (path.dirname(notePath) !== root) continue;
      let stat: fs.Stats;
      try {
        stat = fs.lstatSync(notePath);
      } catch {
        continue;
      }
      if (!stat.isFile() || stat.isSymbolicLink()) continue;
      notes.push(Object.freeze({
        fileName: entry.name,
        path: notePath,
        updatedAt: stat.mtime.toISOString(),
      }));
    }
  } catch {
    return Object.freeze([]);
  }
  notes.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  return Object.freeze(notes.slice(0, limit));
}

/** Read one exact bounded Windows Call Assistant report for the trusted renderer. */
export function readWindowsInboundCallNote(input: {
  fileName: string;
  notesDir?: string;
}): WindowsInboundCallNoteDetail {
  if (!NOTE_FILENAME.test(input.fileName)) noteError('The Windows inbound call note filename is invalid.');
  const root = notesDirectory(input.notesDir);
  let directory: fs.Stats;
  try {
    directory = fs.lstatSync(root);
  } catch {
    noteError('The Windows inbound call note directory is unavailable.');
  }
  if (!directory.isDirectory() || directory.isSymbolicLink()) {
    noteError('The Windows inbound call note directory is invalid.');
  }
  const notePath = path.resolve(root, input.fileName);
  if (path.dirname(notePath) !== root) noteError('The Windows inbound call note path is invalid.');

  try {
    const pathStat = fs.lstatSync(notePath);
    const realRoot = fs.realpathSync.native(root);
    const realNote = fs.realpathSync.native(notePath);
    if (!pathStat.isFile() || pathStat.isSymbolicLink() || path.dirname(realNote) !== realRoot) {
      noteError('The Windows inbound call note path is invalid.');
    }
  } catch (error) {
    if ((error as { code?: unknown } | undefined)?.code === 'windows_inbound_note_invalid') throw error;
    noteError('The Windows inbound call note is unavailable.');
  }

  const noFollow = typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0;
  let descriptor: number | undefined;
  try {
    descriptor = fs.openSync(notePath, fs.constants.O_RDONLY | noFollow);
    const stat = fs.fstatSync(descriptor);
    if (!stat.isFile() || stat.size > NOTE_READ_BYTES_LIMIT) {
      noteError('The Windows inbound call note is invalid.');
    }
    const content = fs.readFileSync(descriptor, 'utf8');
    if (Buffer.byteLength(content, 'utf8') > NOTE_READ_BYTES_LIMIT) {
      noteError('The Windows inbound call note is too large.');
    }
    return Object.freeze({
      fileName: input.fileName,
      updatedAt: stat.mtime.toISOString(),
      content,
    });
  } catch (error) {
    if ((error as { code?: unknown } | undefined)?.code === 'windows_inbound_note_invalid') throw error;
    return noteError('The Windows inbound call note is unavailable.');
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
}
