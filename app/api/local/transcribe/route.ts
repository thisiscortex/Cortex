import fs from 'fs';
import path from 'path';
import os from 'os';
import { randomUUID } from 'crypto';
import { spawn } from 'child_process';
import { NextResponse } from 'next/server';
import { findPythonBin, SCRIPTS_DIR } from '@/lib/paths';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BYTES = 25 * 1024 * 1024;
const MAX_DURATION_MS = 5 * 60 * 1000;
// Keep the compact microphone fallback on the same canonical checkpoint as
// Electron Live Voice and the managed installer.  The Python helper defaults
// to the same value as a second boundary, but the route passes it explicitly so
// a stale WHISPER_MODEL environment value cannot create a second `base` copy.
const LOCAL_WHISPER_MODEL = 'small';

// Windows Python defaults to cp1252 for stdio and crashes on non-Latin-1
// transcript text (e.g. Vietnamese). Force UTF-8 on Windows; no-op elsewhere.
const PY_ENV: NodeJS.ProcessEnv =
  process.platform === 'win32'
    ? { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }
    : process.env;

function numberField(value: FormDataEntryValue | null): number {
  if (typeof value !== 'string') return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
}

function localWhisperTranscribe(params: {
  filePath: string;
}): Promise<{ text: string }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(findPythonBin(), [path.join(SCRIPTS_DIR, 'local_whisper_transcribe.py')], { env: PY_ENV });
    proc.stdin.write(JSON.stringify({
      file_path: params.filePath,
      model: LOCAL_WHISPER_MODEL,
    }));
    proc.stdin.end();

    let out = '';
    let err = '';
    proc.stdout.on('data', (d) => (out += d));
    proc.stderr.on('data', (d) => (err += d));
    proc.on('error', (e) => reject(e));
    proc.on('close', () => {
      let result: any;
      try {
        result = JSON.parse(out);
      } catch {
        return reject(new Error('Local Whisper error: ' + (out || err).slice(0, 400)));
      }
      if (result?.error) return reject(new Error(result.error));
      resolve({ text: typeof result?.text === 'string' ? result.text : '' });
    });
  });
}

export async function POST(req: Request) {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: 'Expected multipart form data' }, { status: 400 });
  }

  const file = form.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'No audio file provided' }, { status: 400 });
  }
  if (file.size <= 0) {
    return NextResponse.json({ error: 'Audio file is empty' }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: `Audio exceeds the ${MAX_BYTES / (1024 * 1024)} MB limit` }, { status: 413 });
  }
  const durationMs = numberField(form.get('duration_ms'));
  if (durationMs > MAX_DURATION_MS) {
    return NextResponse.json({ error: 'Audio exceeds the 5 minute limit' }, { status: 413 });
  }

  const tmp = path.join(os.tmpdir(), `local-whisper-${randomUUID()}.webm`);
  try {
    fs.writeFileSync(tmp, Buffer.from(await file.arrayBuffer()));
    const result = await localWhisperTranscribe({
      filePath: tmp,
    });
    return NextResponse.json(result);
  } catch (e: any) {
    return NextResponse.json({ error: e.message || 'Local Whisper transcription failed' }, { status: 500 });
  } finally {
    try { fs.rmSync(tmp, { force: true }); } catch { /* best-effort cleanup */ }
  }
}
