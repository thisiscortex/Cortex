import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { NextResponse } from 'next/server';
import type { UploadedFile } from '@/lib/types';
import { UPLOADS_DIR } from '@/lib/paths';
import { slugToCwd } from '@/lib/sessions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Cap per-file size so a stray large upload can't fill the disk. Attachments
// here are meant for images and small docs, not bulk transfers.
const MAX_BYTES = 25 * 1024 * 1024; // 25 MB

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg', '.heic']);

// Strip directory components and characters that could escape the uploads dir
// or confuse the shell when the path is later handed to the Claude CLI.
function safeName(name: string): string {
  const base = path.basename(name).replace(/[^\w.\-]+/g, '_');
  return base.slice(0, 120) || 'file';
}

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

  // For local CLI sessions, store the file inside the session's working
  // directory so `claude -p` can read it without an interactive permission
  // prompt (reads outside cwd are blocked in non-interactive mode). Other
  // sources (no resolvable cwd) fall back to the shared uploads dir.
  const slug = form.get('slug');
  const cwd = typeof slug === 'string' && slug ? slugToCwd(slug) : null;
  const targetDir = cwd ? path.join(cwd, '.uploads') : UPLOADS_DIR;

  fs.mkdirSync(targetDir, { recursive: true });

  const saved: UploadedFile[] = [];
  try {
    for (const file of entries) {
      if (file.size > MAX_BYTES) {
        return NextResponse.json(
          { error: `${file.name} exceeds the ${MAX_BYTES / (1024 * 1024)} MB limit` },
          { status: 413 },
        );
      }
      const name = safeName(file.name);
      const dest = path.join(targetDir, `${randomUUID()}-${name}`);
      const buf = Buffer.from(await file.arrayBuffer());
      fs.writeFileSync(dest, buf);
      saved.push({
        name: file.name,
        path: dest,
        isImage:
          file.type.startsWith('image/') || IMAGE_EXT.has(path.extname(name).toLowerCase()),
      });
    }
  } catch (e: any) {
    return NextResponse.json({ error: e.message || 'Could not save upload' }, { status: 500 });
  }

  return NextResponse.json({ files: saved });
}
