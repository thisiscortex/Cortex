import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { INBOUND_CALL_NOTES_DIR } from '@/lib/paths';
import type { InboundCallResult } from '@/lib/voice/inbound-call-result';
import type { InboundCaller } from './caller';

const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const TRANSCRIPT_LIMIT = 256;
const TRANSCRIPT_BYTES_LIMIT = 128 * 1024;
const HISTORY_LIMIT = 100;
const NOTE_READ_BYTES_LIMIT = 256 * 1024;
const CARD_LIKE_DIGITS = /(?:\d[ -]?){13,19}\b/g;
const FLAGGED_CODE = /\b(?:code|passcode|pin|one[- ]time(?:[- ]pass(?:word|code))?|mã)\b\s*(?:is|:|-)?\s*\d{3,12}\b/giu;
const NOTE_FILENAME = /^\d{4}-\d{2}-\d{2}-\d{4}-[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\.md$/;

export interface InboundCallTranscriptEntry {
  role: 'caller' | 'cortex';
  text: string;
  at: string;
}

export interface WriteInboundCallNoteInput {
  /** What the banner showed and Contacts knows; not something the caller said. */
  caller?: InboundCaller | null;
  sessionId: string;
  receivedAt: string;
  completedAt: string;
  result: InboundCallResult;
  transcript: readonly InboundCallTranscriptEntry[];
  notesDir?: string;
}

/** A target-free Finder-reveal descriptor for one private inbound-call note. */
export interface InboundCallNoteSummary {
  fileName: string;
  path: string;
  updatedAt: string;
}

/** A bounded private note payload for the explicit in-app history reader. */
export interface InboundCallNoteDetail {
  fileName: string;
  updatedAt: string;
  content: string;
}

function noteError(message: string): never {
  throw Object.assign(new Error(message), { code: 'inbound_call_note_invalid' });
}

function timestamp(value: string): Date {
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString() !== value) noteError('The inbound call timestamp is invalid.');
  return parsed;
}

function frontmatter(value: string | null): string {
  return value === null ? 'null' : JSON.stringify(value);
}

/** Keep model strings as text, never a Markdown control surface. */
function markdownText(value: string): string {
  return value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\r?\n/g, ' ')
    .replace(/^\s*#{1,6}\s/gm, '\\$&')
    .trim();
}

/** Conservative redaction for high-confidence payment/card and spoken-code data. */
export function redactInboundTranscript(value: string): string {
  return value
    .replace(CARD_LIKE_DIGITS, '[redacted]')
    .replace(FLAGGED_CODE, '[redacted]');
}

function transcriptLines(entries: readonly InboundCallTranscriptEntry[]): string[] {
  if (entries.length > TRANSCRIPT_LIMIT) noteError('The inbound call transcript is too large.');
  let bytes = 0;
  return entries.map((entry) => {
    if (!entry || (entry.role !== 'caller' && entry.role !== 'cortex') || typeof entry.text !== 'string') {
      noteError('The inbound call transcript is invalid.');
    }
    const redacted = redactInboundTranscript(entry.text);
    bytes += Buffer.byteLength(redacted, 'utf8');
    if (bytes > TRANSCRIPT_BYTES_LIMIT) noteError('The inbound call transcript is too large.');
    const label = entry.role === 'caller' ? 'Caller' : 'Cortex';
    return `**${label}:** ${markdownText(redacted)}`;
  });
}

function filename(received: Date, sessionId: string): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${received.getFullYear()}-${pad(received.getMonth() + 1)}-${pad(received.getDate())}-${pad(received.getHours())}${pad(received.getMinutes())}-${sessionId}.md`;
}

/**
 * List only regular Markdown files created by this note writer. This is a
 * read-only Finder-reveal feed: it never parses or returns note content.
 */
export function listInboundCallNotes(input: { notesDir?: string; limit?: number } = {}): readonly InboundCallNoteSummary[] {
  const notesDir = input.notesDir || INBOUND_CALL_NOTES_DIR;
  const root = path.resolve(notesDir);
  const limit = Math.min(HISTORY_LIMIT, Math.max(1, Math.floor(input.limit || HISTORY_LIMIT)));
  let directory: fs.Stats;
  try {
    directory = fs.lstatSync(root);
  } catch {
    return Object.freeze([]);
  }
  if (!directory.isDirectory() || directory.isSymbolicLink()) return Object.freeze([]);

  const notes: InboundCallNoteSummary[] = [];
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

/**
 * Read one exact, regular note for the authenticated in-app history viewer.
 * The filename grammar and no-follow open keep this separate from arbitrary
 * filesystem reads, while the byte ceiling keeps the renderer response
 * bounded even if a user later edits their own note.
 */
export function readInboundCallNote(input: { fileName: string; notesDir?: string }): InboundCallNoteDetail {
  if (!NOTE_FILENAME.test(input.fileName)) noteError('The inbound call note filename is invalid.');
  const root = path.resolve(input.notesDir || INBOUND_CALL_NOTES_DIR);
  let directory: fs.Stats;
  try {
    directory = fs.lstatSync(root);
  } catch {
    noteError('The inbound call note directory is unavailable.');
  }
  if (!directory.isDirectory() || directory.isSymbolicLink()) {
    noteError('The inbound call note directory is invalid.');
  }
  const notePath = path.resolve(root, input.fileName);
  if (path.dirname(notePath) !== root) noteError('The inbound call note path is invalid.');

  const noFollow = typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0;
  let descriptor: number | undefined;
  try {
    descriptor = fs.openSync(notePath, fs.constants.O_RDONLY | noFollow);
    const stat = fs.fstatSync(descriptor);
    if (!stat.isFile() || stat.size > NOTE_READ_BYTES_LIMIT) {
      noteError('The inbound call note is invalid.');
    }
    const content = fs.readFileSync(descriptor, 'utf8');
    if (Buffer.byteLength(content, 'utf8') > NOTE_READ_BYTES_LIMIT) {
      noteError('The inbound call note is too large.');
    }
    return Object.freeze({
      fileName: input.fileName,
      updatedAt: stat.mtime.toISOString(),
      content,
    });
  } catch (error) {
    if ((error as { code?: unknown } | undefined)?.code === 'inbound_call_note_invalid') throw error;
    return noteError('The inbound call note is unavailable.');
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
}

export function renderInboundCallNote(input: WriteInboundCallNoteInput): string {
  if (!SESSION_ID.test(input.sessionId) || !input.result || input.result.sessionId !== input.sessionId) {
    noteError('The inbound call note session is invalid.');
  }
  const received = timestamp(input.receivedAt);
  const completed = timestamp(input.completedAt);
  const durationSeconds = Math.max(0, Math.floor((completed.getTime() - received.getTime()) / 1_000));
  const caller = input.result.callerName || 'unknown caller';
  const details = input.result.details.length
    ? input.result.details.map((detail) => `- ${markdownText(detail)}`).join('\n')
    : '- None recorded';
  const followUps = input.result.followUps.length
    ? input.result.followUps.map((followUp) => `- [ ] ${markdownText(followUp)}`).join('\n')
    : '- [ ] None recorded';
  return [
    '---',
    `session: ${frontmatter(input.sessionId)}`,
    `received: ${frontmatter(input.receivedAt)}`,
    `duration_seconds: ${durationSeconds}`,
    `outcome: ${frontmatter(input.result.outcome)}`,
    `urgency: ${frontmatter(input.result.urgency)}`,
    `caller_name: ${frontmatter(input.result.callerName)}`,
    `callback_number: ${frontmatter(input.result.callbackNumber)}`,
    ...(input.caller ? [
      `caller_number: ${frontmatter(input.caller.numbers.join(', ') || null)}`,
      `caller_trusted: ${input.caller.trusted}`,
    ] : []),
    'transcribed: true',
    '---',
    '',
    `# Call from ${markdownText(caller)}`,
    '',
    '## Purpose',
    markdownText(input.result.purpose),
    '',
    '## Details',
    details,
    '',
    '## Follow-ups',
    followUps,
    '',
    '## Summary',
    markdownText(input.result.summary),
    '',
    '## Transcript',
    ...transcriptLines(input.transcript),
    '',
  ].join('\n');
}

/** Write a private markdown note with same-directory atomic replacement. */
export function writeInboundCallNote(input: WriteInboundCallNoteInput): string {
  const received = timestamp(input.receivedAt);
  if (!SESSION_ID.test(input.sessionId)) noteError('The inbound call note session is invalid.');
  const notesDir = input.notesDir || INBOUND_CALL_NOTES_DIR;
  fs.mkdirSync(notesDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(notesDir, 0o700);
  const target = path.join(notesDir, filename(received, input.sessionId));
  const temporary = path.join(notesDir, `.${path.basename(target)}.${randomBytes(12).toString('hex')}.tmp`);
  const content = renderInboundCallNote(input);
  try {
    fs.writeFileSync(temporary, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    fs.chmodSync(temporary, 0o600);
    fs.renameSync(temporary, target);
    fs.chmodSync(target, 0o600);
    return target;
  } catch (error) {
    try { fs.rmSync(temporary, { force: true }); } catch { /* best-effort only */ }
    throw error;
  }
}
