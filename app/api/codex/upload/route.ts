import fs from 'fs';
import path from 'path';
import os from 'os';
import { randomUUID } from 'crypto';
import { NextResponse } from 'next/server';
import { codexUpload, type CodexAttachment } from '@/lib/codex-web';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BYTES = 25 * 1024 * 1024; // 25 MB

// Upload composer attachments to the ChatGPT backend and return their file_ids
// so the send can reference them. Bytes are staged to a temp file because the
// Python uploader reads from a path, then removed once ChatGPT has the file.
export async function POST(req: Request) {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: 'Expected multipart form data' }, { status: 400 });
  }

  const entries = form.getAll('files').filter((f): f is File => f instanceof File);
  if (!entries.length) {
    return NextResponse.json({ error: 'No files provided' }, { status: 400 });
  }

  const staged: string[] = [];
  try {
    const results: CodexAttachment[] = [];
    for (const file of entries) {
      if (file.size > MAX_BYTES) {
        return NextResponse.json(
          { error: `${file.name} exceeds the ${MAX_BYTES / (1024 * 1024)} MB limit` },
          { status: 413 },
        );
      }
      const tmp = path.join(os.tmpdir(), `codex-upload-${randomUUID()}`);
      fs.writeFileSync(tmp, Buffer.from(await file.arrayBuffer()));
      staged.push(tmp);
      results.push(
        await codexUpload({
          filePath: tmp,
          fileName: file.name,
          contentType: file.type || 'application/octet-stream',
        }),
      );
    }
    return NextResponse.json({ files: results });
  } catch (e: any) {
    return NextResponse.json({ error: e.message || 'Upload failed' }, { status: 500 });
  } finally {
    for (const p of staged) {
      try { fs.rmSync(p, { force: true }); } catch { /* best-effort cleanup */ }
    }
  }
}
