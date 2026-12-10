import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { getCodexAuth } from '@/lib/codex-web';
import { findPythonBin, SCRIPTS_DIR } from '@/lib/paths';
import type { BrainBuildAuthority } from './jobs';

const TEXT_EXTENSIONS = new Set(['.txt', '.md', '.srt', '.vtt']);
const MEDIA_TYPES: Record<string, string> = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.webm': 'audio/webm', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska' };
const MAX_TEXT_BYTES = 128 * 1024;
const MAX_OUTPUT_BYTES = 100 * 1024;

/** Reuses the same fixed Python transcribers and model as the upload routes. */
function transcribe(script: 'codex_transcribe.py' | 'local_whisper_transcribe.py', input: Record<string, unknown>, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const proc = spawn(findPythonBin(), [path.join(SCRIPTS_DIR, script)], { signal, windowsHide: true, env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' } });
    let output = '';
    let bytes = 0;
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => {
      bytes += Buffer.byteLength(chunk, 'utf8');
      if (bytes > 512 * 1024) { proc.kill(); reject(new Error('Transcription output exceeds the limit.')); }
      else output += chunk;
    });
    proc.stderr.resume();
    proc.stdin.on('error', () => {});
    proc.on('error', () => reject(new Error('Transcription unavailable.')));
    proc.on('close', code => {
      try {
        const result = JSON.parse(output);
        if (code !== 0 || result.error || typeof result.text !== 'string') throw new Error();
        resolve(result.text);
      } catch { reject(new Error('Transcription unavailable.')); }
    });
    proc.stdin.end(JSON.stringify(input));
  });
}

export async function transcribeBrainMedia(args: Record<string, unknown>, authority: BrainBuildAuthority): Promise<{ text: string }> {
  if (!authority.isActive()) throw new Error('Media transcription requires an active turn.');
  const source = args.filePath;
  if (typeof source !== 'string' || !path.isAbsolute(source) || source.includes('\0')) throw new Error('A local absolute filePath is required.');
  const extension = path.extname(source).toLowerCase();
  const isText = TEXT_EXTENSIONS.has(extension);
  if (!isText && !MEDIA_TYPES[extension]) throw new Error('Unsupported transcript or media file type.');
  let bytes: Buffer;
  try {
    const normalized = path.resolve(source);
    let current = path.parse(normalized).root;
    for (const part of normalized.slice(current.length).split(path.sep).filter(Boolean)) {
      current = path.join(current, part);
      if (fs.lstatSync(current).isSymbolicLink()) throw new Error();
    }
    const descriptor = fs.openSync(normalized, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
      const stat = fs.fstatSync(descriptor);
      if (!stat.isFile() || stat.size === 0 || stat.size > (isText ? MAX_TEXT_BYTES : 25 * 1024 * 1024)) throw new Error();
      bytes = fs.readFileSync(descriptor);
      if (bytes.length > (isText ? MAX_TEXT_BYTES : 25 * 1024 * 1024)) throw new Error();
    } finally { fs.closeSync(descriptor); }
  } catch { throw new Error('File must be a readable regular file without symlinks and within the size limit.'); }
  const finish = (value: string) => {
    if (!authority.isActive()) throw new Error('Media transcription authority expired.');
    const text = value.trim();
    if (Buffer.byteLength(JSON.stringify({ text }), 'utf8') > MAX_OUTPUT_BYTES) throw new Error('Transcript exceeds the 100 KiB response limit. Split the source file.');
    return { text };
  };
  if (isText) return finish(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-brain-media-'));
  const staged = path.join(directory, `source${extension}`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5 * 60 * 1000);
  const lease = setInterval(() => { if (!authority.isActive()) controller.abort(); }, 500);
  timer.unref?.(); lease.unref?.();
  try {
    fs.writeFileSync(staged, bytes, { mode: 0o600, flag: 'wx' });
    let text: string;
    try {
      getCodexAuth();
      text = await transcribe('codex_transcribe.py', { file_path: staged, file_name: `source${extension}`, content_type: MEDIA_TYPES[extension], language: '', duration_ms: 0 }, controller.signal);
    } catch {
      controller.signal.throwIfAborted();
      text = await transcribe('local_whisper_transcribe.py', { file_path: staged, model: 'small' }, controller.signal);
    }
    return finish(text);
  } catch { throw new Error(controller.signal.aborted ? 'Media transcription cancelled or timed out.' : 'Media transcription failed. Check Codex login or local Whisper availability.'); }
  finally { clearTimeout(timer); clearInterval(lease); fs.rmSync(directory, { force: true, recursive: true }); }
}
