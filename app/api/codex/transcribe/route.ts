import fs from 'fs';
import path from 'path';
import os from 'os';
import { randomUUID } from 'crypto';
import { NextResponse } from 'next/server';
import { codexTranscribe, getCodexAuth } from '@/lib/codex-web';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BYTES = 25 * 1024 * 1024;
const MAX_DURATION_MS = 5 * 60 * 1000;
const DEFAULT_FILE_NAME = 'whisper.webm';

function cleanLanguage(value: FormDataEntryValue | null): string {
  if (typeof value !== 'string') return '';
  const clean = value.trim();
  return /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(clean) ? clean : '';
}

function numberField(value: FormDataEntryValue | null): number {
  if (typeof value !== 'string') return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
}

export async function GET() {
  try {
    getCodexAuth();
    return NextResponse.json({ available: true });
  } catch (e: any) {
    return NextResponse.json({ available: false, error: e.message || 'Codex is not logged in' });
  }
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

  const tmp = path.join(os.tmpdir(), `codex-transcribe-${randomUUID()}.webm`);
  try {
    fs.writeFileSync(tmp, Buffer.from(await file.arrayBuffer()));
    const result = await codexTranscribe({
      filePath: tmp,
      fileName: file.name || DEFAULT_FILE_NAME,
      contentType: file.type || 'audio/webm',
      language: cleanLanguage(form.get('language')),
      durationMs,
    });
    return NextResponse.json(result);
  } catch (e: any) {
    return NextResponse.json({ error: e.message || 'Transcription failed' }, { status: 500 });
  } finally {
    try { fs.rmSync(tmp, { force: true }); } catch { /* best-effort cleanup */ }
  }
}
